"""DPDP Act 2023 governance: consent gate, PII redaction, hash-chained audit logs, erasure."""

from __future__ import annotations

import hashlib
import json
import re
import threading
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


# Indian & general insurance PII patterns for pre-storage / pre-log redaction.
PII_PATTERNS: Tuple[Tuple[str, re.Pattern[str], str], ...] = (
    ("POLICY_ID", re.compile(r"\bPOL-[A-Z0-9]+(?:-[A-Z0-9]+)*\b", re.IGNORECASE), "[REDACTED_POLICY_ID]"),
    ("AADHAAR", re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b"), "[REDACTED_AADHAAR]"),
    ("PAN", re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b"), "[REDACTED_PAN]"),
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
    ("PHONE", re.compile(r"(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3}\)?[\s-]?)?\d{3}[\s-]?\d{4}\b"), "[REDACTED_PHONE]"),
    ("CARD", re.compile(r"\b(?:\d{4}[\s-]){3}\d{4}\b"), "[REDACTED_CARD]"),
    ("IFSC", re.compile(r"\b[A-Z]{4}0[A-Z0-9]{6}\b"), "[REDACTED_IFSC]"),
)

VALID_PURPOSES = frozenset(
    {
        "claim_intake_assistance",
        "call_transcription",
        "acoustic_stress_triage_human_review",
        "quality_assurance",
        "policy_retrieval",
    }
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def redact_pii(text: str) -> Tuple[str, Dict[str, int]]:
    """Redact PII entities from text, returning (redacted_text, counts_by_type)."""
    redacted = text
    counts: Dict[str, int] = {}
    for label, pattern, token in PII_PATTERNS:
        redacted, n = pattern.subn(token, redacted)
        if n:
            counts[label] = n
    return redacted, counts


def hash_identifier(value: str, salt: str = "cypher-dpdp-v1") -> str:
    """One-way SHA-256 pseudonymization for caller/subject identifiers."""
    return hashlib.sha256(f"{salt}:{value}".encode("utf-8")).hexdigest()[:16]


@dataclass
class ConsentRecord:
    call_id: str
    caller_ref: str  # pseudonymized reference
    granted: bool
    purposes: List[str]
    notice_version: str
    language: str
    recorded_by: str
    granted_at: str = field(default_factory=_utc_now)
    expires_at: str = ""
    revoked_at: Optional[str] = None
    channel: str = "voice_ivr"

    def is_valid_for(self, purpose: str) -> bool:
        if not self.granted or self.revoked_at is not None:
            return False
        if purpose not in self.purposes:
            return False
        if self.expires_at:
            exp = datetime.fromisoformat(self.expires_at)
            if datetime.now(timezone.utc) > exp:
                return False
        return True


class ConsentRegistry:
    """Thread-safe DPDP consent manager enforcing purpose limitation & revocation."""

    def __init__(self, retention_days: int = 180) -> None:
        self._retention_days = retention_days
        self._lock = threading.Lock()
        self._records: Dict[str, ConsentRecord] = {}

    def record_consent(
        self,
        call_id: str,
        caller_id: str,
        granted: bool,
        purposes: List[str],
        notice_version: str = "dpdp-2023-v1.0",
        language: str = "en",
        recorded_by: str = "agent",
        channel: str = "voice_ivr",
    ) -> ConsentRecord:
        invalid = [p for p in purposes if p not in VALID_PURPOSES]
        if invalid:
            raise ValueError(f"Unsupported DPDP processing purposes: {invalid}")
        expires = (datetime.now(timezone.utc) + timedelta(days=self._retention_days)).isoformat()
        rec = ConsentRecord(
            call_id=call_id,
            caller_ref=hash_identifier(caller_id),
            granted=granted,
            purposes=sorted(set(purposes)),
            notice_version=notice_version,
            language=language,
            recorded_by=recorded_by,
            expires_at=expires,
            channel=channel,
        )
        with self._lock:
            self._records[call_id] = rec
        return rec

    def revoke_consent(self, call_id: str) -> Optional[ConsentRecord]:
        with self._lock:
            rec = self._records.get(call_id)
            if rec is None:
                return None
            rec.revoked_at = _utc_now()
            rec.granted = False
            return rec

    def check(self, call_id: str, purpose: str) -> bool:
        with self._lock:
            rec = self._records.get(call_id)
            return rec.is_valid_for(purpose) if rec else False

    def get(self, call_id: str) -> Optional[ConsentRecord]:
        with self._lock:
            return self._records.get(call_id)

    def erase_caller(self, caller_id: str) -> int:
        """Erase all consent records belonging to a caller (right to erasure)."""
        ref = hash_identifier(caller_id)
        with self._lock:
            keys = [k for k, v in self._records.items() if v.caller_ref == ref]
            for k in keys:
                del self._records[k]
            return len(keys)


@dataclass
class AuditEvent:
    seq: int
    timestamp: str
    event_type: str
    actor_id: str
    call_id: Optional[str]
    purpose: str
    payload: Dict[str, Any]
    prev_hash: str
    event_hash: str


class AuditLogger:
    """Append-only SHA-256 hash-chained audit logger for tamper-evident governance."""

    GENESIS_HASH = "0" * 64

    def __init__(self, log_path: Optional[Path] = None, redact: bool = True) -> None:
        self._log_path = log_path
        self._redact = redact
        self._lock = threading.Lock()
        self._events: List[AuditEvent] = []
        self._last_hash = self.GENESIS_HASH
        if self._log_path is not None:
            self._log_path.parent.mkdir(parents=True, exist_ok=True)
            if self._log_path.exists():
                self._load_existing()

    def _load_existing(self) -> None:
        assert self._log_path is not None
        with self._log_path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                data = json.loads(line)
                ev = AuditEvent(**data)
                self._events.append(ev)
                self._last_hash = ev.event_hash

    @staticmethod
    def _compute_hash(
        seq: int,
        timestamp: str,
        event_type: str,
        actor_id: str,
        call_id: Optional[str],
        purpose: str,
        payload: Dict[str, Any],
        prev_hash: str,
    ) -> str:
        canonical = json.dumps(
            {
                "seq": seq,
                "timestamp": timestamp,
                "event_type": event_type,
                "actor_id": actor_id,
                "call_id": call_id,
                "purpose": purpose,
                "payload": payload,
                "prev_hash": prev_hash,
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()

    def _sanitize_payload(self, obj: Any) -> Any:
        if not self._redact:
            return obj
        if isinstance(obj, str):
            redacted, _ = redact_pii(obj)
            return redacted
        if isinstance(obj, dict):
            return {k: self._sanitize_payload(v) for k, v in obj.items()}
        if isinstance(obj, list):
            return [self._sanitize_payload(v) for v in obj]
        return obj

    def log(
        self,
        event_type: str,
        actor_id: str,
        purpose: str,
        payload: Dict[str, Any],
        call_id: Optional[str] = None,
    ) -> AuditEvent:
        clean_payload = self._sanitize_payload(payload)
        with self._lock:
            seq = len(self._events) + 1
            ts = _utc_now()
            ev_hash = self._compute_hash(seq, ts, event_type, actor_id, call_id, purpose, clean_payload, self._last_hash)
            ev = AuditEvent(
                seq=seq,
                timestamp=ts,
                event_type=event_type,
                actor_id=actor_id,
                call_id=call_id,
                purpose=purpose,
                payload=clean_payload,
                prev_hash=self._last_hash,
                event_hash=ev_hash,
            )
            self._events.append(ev)
            self._last_hash = ev_hash
            if self._log_path is not None:
                with self._log_path.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(asdict(ev), sort_keys=True) + "\n")
            return ev

    def recent(self, limit: int = 50, call_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            items = self._events if call_id is None else [e for e in self._events if e.call_id == call_id]
            return [asdict(e) for e in items[-limit:]]

    def verify_integrity(self) -> Tuple[bool, Optional[int]]:
        """Re-compute the entire SHA-256 hash chain. Returns (is_valid, first_bad_seq)."""
        prev = self.GENESIS_HASH
        with self._lock:
            for ev in self._events:
                if ev.prev_hash != prev:
                    return False, ev.seq
                expected = self._compute_hash(
                    ev.seq, ev.timestamp, ev.event_type, ev.actor_id, ev.call_id, ev.purpose, ev.payload, prev
                )
                if ev.event_hash != expected:
                    return False, ev.seq
                prev = ev.event_hash
        return True, None


def enforce_human_review_guardrail(result: Dict[str, Any], stress_threshold: float = 65.0) -> Dict[str, Any]:
    """Guarantee no model output ever triggers automated fraud or claim denial decisions."""
    score = float(result.get("score", result.get("stress_score", 0.0)))
    result["decision_mode"] = "human_review_only"
    result["automated_fraud_decision"] = False
    result["requires_human_review"] = score >= stress_threshold
    result["governance_notice"] = (
        "Acoustic and linguistic stress indicators are assistive triage signals for human review only. "
        "Automated fraud determinations or adverse claim decisions are strictly prohibited."
    )
    return result
