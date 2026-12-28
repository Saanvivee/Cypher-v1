"""Kafka + Redis weighted human-in-the-loop triage queue & per-agent claims registry."""

from __future__ import annotations

import json
import threading
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Dict, List, Optional

from ml_backend.config import StreamingConfig

CLAIM_TYPE_WEIGHTS: Dict[str, float] = {
    "life": 1.0,
    "health": 0.9,
    "commercial": 0.8,
    "home": 0.7,
    "auto": 0.6,
    "liability": 0.55,
    "general": 0.5,
}

HIGH_PRIORITY_INTENTS = frozenset({"escalation_request", "appeal_denial", "file_claim"})
CRITICAL_KEYWORDS = frozenset({"death", "deceased", "hospital", "emergency", "injury", "injured", "homeless", "fire", "flood"})


@dataclass
class TriageDecision:
    call_id: str
    agent_id: Optional[str]
    claim_type: str
    stress: float
    urgency: float
    confidence: float
    priority_score: float
    urgency_level: str  # critical | high | medium | low
    escalate: bool
    escalation_reason: Optional[str]
    agent_guidance: List[str]
    queue_position_weight: float
    decision_mode: str = "human_review_only"
    automated_fraud_decision: bool = False
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


@dataclass
class AgentClaimRecord:
    claim_id: str
    call_id: str
    agent_id: str
    caller_ref: str
    claim_type: str
    status: str  # open | under_review | escalated | pending_docs | closed
    stress_score: float
    urgency_level: str
    priority_score: float
    flagged_for_human_review: bool
    language: str
    qa_notes: List[Dict[str, object]] = field(default_factory=list)
    summary: str = ""
    transcript_excerpt: List[str] = field(default_factory=list)
    updated_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def compute_triage_score(
    call_id: str,
    stress_score: float,
    stress_confidence: float,
    sentiment_score: float,
    urgency_indicators: List[str],
    call_duration_seconds: int,
    claim_type: str,
    keywords: List[str],
    intent: str,
    agent_id: Optional[str] = None,
    wait_seconds: int = 0,
) -> TriageDecision:
    """Compute weighted triage priority score for human-in-the-loop claims routing."""
    stress_norm = max(0.0, min(1.0, stress_score / 100.0))
    sentiment_norm = max(0.0, min(1.0, (-sentiment_score + 1.0) / 2.0))
    urgency_kw_score = min(len(urgency_indicators) / 4.0, 1.0)
    type_weight = CLAIM_TYPE_WEIGHTS.get(claim_type.lower(), 0.55)
    duration_factor = min(call_duration_seconds / 900.0, 1.0)
    aging_boost = min(wait_seconds / 600.0, 1.0) * 0.10
    intent_boost = 0.14 if intent in HIGH_PRIORITY_INTENTS else 0.0
    critical_boost = 0.18 if any(k in CRITICAL_KEYWORDS for k in (keywords + urgency_indicators)) else 0.0

    urgency = min(
        100.0,
        round(
            (
                0.28 * stress_norm
                + 0.18 * sentiment_norm
                + 0.20 * urgency_kw_score
                + 0.10 * type_weight
                + 0.08 * duration_factor
                + aging_boost
                + intent_boost
                + critical_boost
            )
            * 100.0,
            1,
        ),
    )
    confidence = round((max(0.0, min(1.0, stress_confidence)) * 0.65 + 0.35) * 100.0, 1)
    priority_score = round(
        min(100.0, urgency * 0.42 + stress_score * 0.33 + confidence * 0.15 + (type_weight * 100.0) * 0.10),
        1,
    )

    if priority_score >= 78.0:
        level = "critical"
    elif priority_score >= 58.0:
        level = "high"
    elif priority_score >= 35.0:
        level = "medium"
    else:
        level = "low"

    escalate = priority_score >= 75.0 or intent == "escalation_request" or stress_score >= 82.0
    reason: Optional[str] = None
    if escalate:
        if intent == "escalation_request":
            reason = "Caller requested a human supervisor"
        elif stress_score >= 82.0:
            reason = "Critical stress signal flagged for human review"
        else:
            reason = "Weighted triage priority threshold exceeded"

    guidance: List[str] = []
    if stress_score >= 65.0:
        guidance.append("Acknowledge emotion explicitly and pace questions gently: 'I hear how stressful this is — let's handle it step by step.'")
    if urgency >= 60.0:
        guidance.append("Prioritize immediate safety and clear SLA timelines for next steps.")
    if claim_type.lower() in ("health", "life"):
        guidance.append("Apply maximum empathy — claim involves personal health or bereavement.")
    if intent == "appeal_denial":
        guidance.append("Review denial rationale carefully and offer formal human adjuster appeal review.")
    if duration_factor > 0.6:
        guidance.append("Summarize captured details so far to avoid repeating questions.")
    if not guidance:
        guidance.append("Continue guided intake and record client responses against suggested questions.")

    queue_weight = round(priority_score / 100.0 + (0.5 if level == "critical" else 0.0), 2)
    return TriageDecision(
        call_id=call_id,
        agent_id=agent_id,
        claim_type=claim_type,
        stress=round(stress_score, 1),
        urgency=urgency,
        confidence=confidence,
        priority_score=priority_score,
        urgency_level=level,
        escalate=escalate,
        escalation_reason=reason,
        agent_guidance=guidance,
        queue_position_weight=queue_weight,
    )


class TriageQueueService:
    """
    Hybrid Kafka + Redis priority queue with automatic thread-safe in-memory fallback.
    Also maintains the per-agent claims list updated from live calls and Q&A notes.
    """

    def __init__(self, config: StreamingConfig) -> None:
        self.config = config
        self._lock = threading.Lock()
        self._in_memory_queue: Dict[str, TriageDecision] = {}
        self._agent_claims: Dict[str, Dict[str, AgentClaimRecord]] = {}  # agent_id -> {call_id: claim}
        self._latencies_ms: List[float] = []
        self._kafka_producer = None
        self._redis = None
        self.kafka_mode = "in_memory"
        self.redis_mode = "in_memory"
        self._init_clients()

    def _init_clients(self) -> None:
        if self.config.kafka_enabled:
            try:
                from kafka import KafkaProducer  # type: ignore

                self._kafka_producer = KafkaProducer(
                    bootstrap_servers=self.config.kafka_bootstrap_servers,
                    value_serializer=lambda v: json.dumps(v).encode("utf-8"),
                    request_timeout_ms=2000,
                )
                self.kafka_mode = "kafka_live"
            except Exception:
                self._kafka_producer = None
                self.kafka_mode = "in_memory_fallback"

        if self.config.redis_enabled:
            try:
                import redis  # type: ignore

                client = redis.Redis.from_url(self.config.redis_url, decode_responses=True, socket_connect_timeout=1)
                client.ping()
                self._redis = client
                self.redis_mode = "redis_live"
            except Exception:
                self._redis = None
                self.redis_mode = "in_memory_fallback"

    def enqueue(self, decision: TriageDecision, event_payload: Optional[Dict[str, object]] = None) -> None:
        with self._lock:
            self._in_memory_queue[decision.call_id] = decision
        if self._redis is not None:
            try:
                self._redis.zadd(self.config.redis_queue_key, {decision.call_id: decision.priority_score})
                self._redis.hset(f"{self.config.redis_queue_key}:meta", decision.call_id, json.dumps(decision.to_dict()))
            except Exception:
                pass
        if self._kafka_producer is not None:
            try:
                self._kafka_producer.send(self.config.kafka_topic_calls, event_payload or decision.to_dict())
                if decision.escalate:
                    self._kafka_producer.send(self.config.kafka_topic_alerts, decision.to_dict())
            except Exception:
                pass

    def get_queue(self, limit: int = 50) -> List[Dict[str, object]]:
        if self._redis is not None:
            try:
                call_ids = self._redis.zrevrange(self.config.redis_queue_key, 0, limit - 1)
                if call_ids:
                    raw_meta = self._redis.hmget(f"{self.config.redis_queue_key}:meta", call_ids)
                    items = []
                    for pos, raw in enumerate(raw_meta, start=1):
                        if raw:
                            d = json.loads(raw)
                            d["position"] = pos
                            items.append(d)
                    return items
            except Exception:
                pass
        with self._lock:
            ordered = sorted(self._in_memory_queue.values(), key=lambda d: -d.priority_score)[:limit]
            out = []
            for pos, d in enumerate(ordered, start=1):
                item = d.to_dict()
                item["position"] = pos
                out.append(item)
            return out

    def upsert_agent_claim(
        self,
        agent_id: str,
        call_id: str,
        caller_ref: str,
        decision: TriageDecision,
        language: str,
        summary: str,
        qa_notes: List[Dict[str, object]],
        transcript_excerpt: Optional[List[str]] = None,
    ) -> AgentClaimRecord:
        status = "escalated" if decision.escalate else ("under_review" if decision.stress >= 65.0 else "open")
        with self._lock:
            bucket = self._agent_claims.setdefault(agent_id, {})
            existing = bucket.get(call_id)
            claim_id = existing.claim_id if existing else f"CLM-{int(time.time()) % 100000}-{call_id[-4:]}"
            rec = AgentClaimRecord(
                claim_id=claim_id,
                call_id=call_id,
                agent_id=agent_id,
                caller_ref=caller_ref,
                claim_type=decision.claim_type,
                status=status,
                stress_score=decision.stress,
                urgency_level=decision.urgency_level,
                priority_score=decision.priority_score,
                flagged_for_human_review=decision.stress >= 65.0 or decision.escalate,
                language=language,
                qa_notes=qa_notes,
                summary=summary[:400],
                transcript_excerpt=[line[:1000] for line in (transcript_excerpt or [])[-100:]],
            )
            bucket[call_id] = rec
            return rec

    def get_agent_claims(self, agent_id: str) -> List[Dict[str, object]]:
        with self._lock:
            items = list(self._agent_claims.get(agent_id, {}).values())
        items.sort(key=lambda c: -c.priority_score)
        return [c.to_dict() for c in items]

    def get_call_context(self, call_id: str) -> Optional[Dict[str, object]]:
        """Return the recorded review context for a supervisor's selected call."""
        with self._lock:
            for bucket in self._agent_claims.values():
                if call_id in bucket:
                    return bucket[call_id].to_dict()
        return None

    def record_latency(self, latency_ms: float) -> None:
        with self._lock:
            self._latencies_ms.append(latency_ms)
            if len(self._latencies_ms) > 1000:
                self._latencies_ms = self._latencies_ms[-1000:]

    def get_metrics(self) -> Dict[str, object]:
        with self._lock:
            lats = sorted(self._latencies_ms)
            q_len = len(self._in_memory_queue)
            agents_count = len(self._agent_claims)
            claims_count = sum(len(v) for v in self._agent_claims.values())
        def pct(p: float) -> float:
            if not lats:
                return 0.0
            idx = min(len(lats) - 1, int(round(p * (len(lats) - 1))))
            return round(lats[idx], 2)
        return {
            "kafka_mode": self.kafka_mode,
            "redis_mode": self.redis_mode,
            "queue_depth": q_len,
            "active_agents_with_claims": agents_count,
            "total_tracked_claims": claims_count,
            "latency_samples": len(lats),
            "latency_p50_ms": pct(0.50),
            "latency_p95_ms": pct(0.95),
            "latency_p99_ms": pct(0.99),
            "latency_slo_ms": self.config.latency_slo_ms,
            "meets_slo": pct(0.95) <= self.config.latency_slo_ms if lats else True,
        }

    def erase_call(self, call_id: str) -> int:
        removed = 0
        with self._lock:
            if self._in_memory_queue.pop(call_id, None) is not None:
                removed += 1
            for bucket in self._agent_claims.values():
                if bucket.pop(call_id, None) is not None:
                    removed += 1
        if self._redis is not None:
            try:
                self._redis.zrem(self.config.redis_queue_key, call_id)
                self._redis.hdel(f"{self.config.redis_queue_key}:meta", call_id)
            except Exception:
                pass
        return removed
