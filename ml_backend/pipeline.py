"""End-to-end real-time Cypher call processing pipeline orchestrator."""

from __future__ import annotations

import threading
import time
from typing import Any, Dict, List, Optional, Sequence

from ml_backend.audio.features import AcousticFeatures, extract_acoustic_features, update_speaker_baseline
from ml_backend.audio.stt import StreamingSTT
from ml_backend.config import AUDIT_LOG_PATH, AppConfig, POLICIES_DIR, get_config
from ml_backend.governance.dpdp import AuditLogger, ConsentRegistry, hash_identifier, redact_pii
from ml_backend.models.fusion import MultimodalStressFusion
from ml_backend.models.hubert_emotion import HuBERTEmotionService
from ml_backend.models.roberta_emotion import RoBERTaEmotionService
from ml_backend.nlp.multilingual import MultilingualTranslator, analyze_transcript_multilingual
from ml_backend.rag.policy_retriever import PolicyRetriever
from ml_backend.rag.question_generator import RAGQuestionGenerator
from ml_backend.streaming.triage_queue import TriageQueueService, compute_triage_score


class CypherPipeline:
    """
    Coordinates DPDP consent verification -> STT -> Acoustic DSP -> Multilingual NLP
    -> HuBERT + RoBERTa + Multimodal Fusion -> RAG Policy Retrieval & Question Gen
    -> Weighted Triage Queue (Kafka/Redis) -> Per-agent claims list -> Audit Log.
    """

    def __init__(
        self,
        config: Optional[AppConfig] = None,
        enable_hf_load: bool = False,
        enable_dense_rag: bool = False,
        audit_log_path=AUDIT_LOG_PATH,
    ) -> None:
        self.config = config or get_config()
        self.consent = ConsentRegistry(retention_days=self.config.governance.retention_days)
        self.audit = AuditLogger(log_path=audit_log_path, redact=self.config.governance.redact_pii_before_logging)
        self.stt = StreamingSTT(backend=self.config.model.stt_backend, model_size=self.config.model.stt_model_size)
        self.translator = MultilingualTranslator(
            model_name=self.config.model.translation_model_name,
            enable_hf_load=enable_hf_load,
        )
        self.hubert = HuBERTEmotionService(
            model_name=self.config.model.hubert_model_name,
            checkpoint_path=self.config.model.hubert_checkpoint,
            labels=self.config.model.emotion_labels,
            enable_hf_load=enable_hf_load,
        )
        self.roberta = RoBERTaEmotionService(
            model_name=self.config.model.roberta_model_name,
            checkpoint_path=self.config.model.roberta_checkpoint,
            labels=self.config.model.emotion_labels,
            enable_hf_load=enable_hf_load,
        )
        self.fusion = MultimodalStressFusion(
            review_threshold=self.config.governance.stress_review_threshold,
            critical_threshold=self.config.governance.critical_stress_threshold,
        )
        self.retriever = PolicyRetriever(
            policies_dir=POLICIES_DIR,
            embedding_model=self.config.model.embedding_model_name,
            enable_dense=enable_dense_rag,
        )
        self.questions = RAGQuestionGenerator(self.retriever)
        self.triage = TriageQueueService(self.config.streaming)
        self._lock = threading.Lock()
        self._baselines: Dict[str, Dict[str, float]] = {}
        self._call_entities: Dict[str, List[Dict[str, str]]] = {}
        self._last_stress: Dict[str, float] = {}
        self._call_transcripts: Dict[str, List[str]] = {}
        self._caller_refs: Dict[str, str] = {}

    def record_consent(
        self,
        call_id: str,
        caller_id: str,
        granted: bool,
        purposes: List[str],
        language: str = "en",
        recorded_by: str = "agent",
    ) -> Dict[str, Any]:
        rec = self.consent.record_consent(
            call_id=call_id,
            caller_id=caller_id,
            granted=granted,
            purposes=purposes,
            language=language,
            recorded_by=recorded_by,
        )
        with self._lock:
            self._caller_refs[call_id] = rec.caller_ref
        self.audit.log(
            event_type="consent_recorded",
            actor_id=recorded_by,
            purpose="claim_intake_assistance",
            call_id=call_id,
            payload={"granted": granted, "purposes": rec.purposes, "language": language, "caller_ref": rec.caller_ref},
        )
        return {
            "call_id": rec.call_id,
            "caller_ref": rec.caller_ref,
            "granted": rec.granted,
            "purposes": rec.purposes,
            "notice_version": rec.notice_version,
            "expires_at": rec.expires_at,
        }

    def process_segment(
        self,
        call_id: str,
        text: Optional[str] = None,
        waveform: Optional[Sequence[float]] = None,
        sample_rate: int = 16000,
        language_hint: Optional[str] = None,
        speaker: str = "caller",
        agent_id: str = "agent_default",
        caller_id: str = "anonymous",
        claim_type: Optional[str] = None,
        call_duration_seconds: int = 0,
        wait_seconds: int = 0,
        bypass_consent_for_demo: bool = False,
    ) -> Dict[str, Any]:
        t0 = time.perf_counter()

        # DPDP consent enforcement gate.
        if self.config.governance.require_explicit_consent and not bypass_consent_for_demo:
            if not self.consent.check(call_id, "claim_intake_assistance"):
                self.audit.log(
                    event_type="consent_denied_block",
                    actor_id=agent_id,
                    purpose="claim_intake_assistance",
                    call_id=call_id,
                    payload={"reason": "missing_or_revoked_consent"},
                )
                raise PermissionError(
                    f"DPDP consent missing or revoked for call_id={call_id}. Record explicit consent before processing."
                )

        # 1. STT if audio provided without text.
        stt_meta: Dict[str, Any] = {"backend": "text_provided", "latency_ms": 0.0}
        raw_text = (text or "").strip()
        if waveform is not None and not raw_text:
            stt_res = self.stt.transcribe(waveform, language_hint=language_hint, fallback_text="", sample_rate=sample_rate)
            raw_text = stt_res.text
            stt_meta = {"backend": stt_res.backend, "latency_ms": stt_res.latency_ms, "language": stt_res.language}
            segments = [
                {"start": s["start"], "end": s["end"],
                 "text": redact_pii(str(s["text"]))[0] if self.config.governance.redact_pii_before_logging else str(s["text"])}
                for s in stt_res.segments if all(k in s for k in ("start", "end", "text"))
            ]
            # Omit segments if a sensitive value crosses a segment boundary.
            joined = " ".join(str(s["text"]) for s in segments).strip()
            expected = redact_pii(raw_text)[0] if self.config.governance.redact_pii_before_logging else raw_text
            if joined == expected.strip():
                stt_meta["segments"] = segments

        # 2. Acoustic DSP (pitch, jitter, shimmer, SNR, ambient noise, tone change).
        acoustic: Optional[AcousticFeatures] = None
        speech_pred = None
        if speaker == "caller" and waveform is not None and len(waveform) > 0:
            with self._lock:
                baseline = self._baselines.get(call_id)
            acoustic = extract_acoustic_features(
                waveform,
                sample_rate=sample_rate,
                transcript_word_count=len(raw_text.split()) if raw_text else None,
                speaker_baseline=baseline,
            )
            with self._lock:
                self._baselines[call_id] = update_speaker_baseline(baseline, acoustic)
            speech_pred = self.hubert.predict(acoustic, waveform=waveform, sample_rate=sample_rate)

        # 3. Multilingual NLP + translation + PII redaction.
        with self._lock:
            existing_entities = list(self._call_entities.get(call_id, []))
        nlp = analyze_transcript_multilingual(
            raw_text,
            translator=self.translator,
            existing_entities=existing_entities,
            redact_pii_flag=self.config.governance.redact_pii_before_logging,
        )
        with self._lock:
            if speaker == "caller":
                self._call_entities.setdefault(call_id, []).extend(nlp.entities)
            if nlp.redacted_text:
                self._call_transcripts.setdefault(call_id, []).append(f"{speaker}: {nlp.redacted_text}")
            prev_stress = self._last_stress.get(call_id)
            summary = " | ".join(self._call_transcripts.get(call_id, [])[-4:])
            transcript_excerpt = list(self._call_transcripts.get(call_id, [])[-100:])
            caller_ref = self._caller_refs.get(call_id) or hash_identifier(caller_id)

        # 4. RoBERTa transcript emotion + multimodal fusion.
        text_pred = self.roberta.predict(nlp.translated_text)
        fused = self.fusion.fuse(
            speech_pred=speech_pred,
            text_pred=text_pred,
            acoustic=acoustic,
            call_duration_seconds=call_duration_seconds,
            previous_stress_score=prev_stress,
            urgency_indicators=nlp.urgency_indicators,
        )
        if speaker == "caller":
            with self._lock:
                self._last_stress[call_id] = fused.score

        # 5. Policy RAG & contextual question generation.
        effective_claim_type = claim_type or nlp.claim_type_hint or "auto"
        questions, policies = self.questions.generate(
            call_id=call_id,
            claim_type=effective_claim_type,
            transcript_summary=nlp.redacted_text,
            stress_level=fused.level,
            urgency_indicators=nlp.urgency_indicators,
            missing_fields=nlp.missing_fields,
        ) if speaker == "caller" else ([], [])

        # 6. Weighted human-in-the-loop triage queue & per-agent claims update.
        triage = compute_triage_score(
            call_id=call_id,
            stress_score=fused.score,
            stress_confidence=fused.confidence,
            sentiment_score=text_pred.sentiment_score,
            urgency_indicators=nlp.urgency_indicators,
            call_duration_seconds=call_duration_seconds,
            claim_type=effective_claim_type,
            keywords=nlp.keywords,
            intent=nlp.intent,
            agent_id=agent_id,
            wait_seconds=wait_seconds,
        )
        qa_notes = self.questions.get_qa_notes(call_id)
        claim = self.triage.upsert_agent_claim(
            agent_id=agent_id,
            call_id=call_id,
            caller_ref=caller_ref,
            decision=triage,
            language=nlp.detected_language,
            summary=summary,
            qa_notes=qa_notes,
            transcript_excerpt=transcript_excerpt,
        ) if speaker == "caller" else None
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        self.triage.record_latency(latency_ms)
        if speaker == "caller":
            self.triage.enqueue(
                triage,
                event_payload={
                    "call_id": call_id,
                    "agent_id": agent_id,
                    "claim_type": effective_claim_type,
                    "stress_score": fused.score,
                    "priority_score": triage.priority_score,
                    "language": nlp.detected_language,
                    "decision_mode": "human_review_only",
                    "automated_fraud_decision": False,
                    "latency_ms": latency_ms,
                },
            )

        # 7. Tamper-evident DPDP audit entry (redacted text only).
        self.audit.log(
            event_type="segment_analyzed",
            actor_id=agent_id,
            purpose="acoustic_stress_triage_human_review",
            call_id=call_id,
            payload={
                "speaker": speaker,
                "language": nlp.detected_language,
                "pii_redacted_counts": nlp.pii_redacted_counts,
                "emotion": fused.emotion_label,
                "stress_score": fused.score,
                "requires_human_review": fused.requires_human_review,
                "automated_fraud_decision": False,
                "latency_ms": latency_ms,
            },
        )

        return {
            "call_id": call_id,
            "transcript_text": redact_pii(raw_text)[0] if self.config.governance.redact_pii_before_logging else raw_text,
            "latency_ms": latency_ms,
            "meets_latency_slo": latency_ms <= self.config.streaming.latency_slo_ms,
            "stt": stt_meta,
            "nlp": {
                "sentiment_score": text_pred.sentiment_score,
                "sentiment_label": text_pred.sentiment_label,
                "detected_language": nlp.detected_language,
                "translation_backend": nlp.translation_backend,
                "translated_text": nlp.redacted_text,
                "pii_redacted_counts": nlp.pii_redacted_counts,
                "keywords": nlp.keywords,
                "entities": nlp.entities,
                "intent": nlp.intent,
                "claim_type_hint": effective_claim_type,
                "urgency_indicators": nlp.urgency_indicators,
                "missing_fields": nlp.missing_fields,
                "confidence": text_pred.confidence,
            },
            "acoustic": acoustic.to_dict() if acoustic else None,
            "model_predictions": {
                "speech": ({"label": speech_pred.label, "confidence": speech_pred.confidence,
                            "backend": speech_pred.backend} if speech_pred else None),
                "text": {"label": text_pred.label, "confidence": text_pred.confidence,
                         "backend": text_pred.backend},
            },
            "stress": fused.to_dict(),
            "scoring": triage.to_dict(),
            "questions": [q.to_dict() for q in questions],
            "policies": [p.to_dict() for p in policies],
            "claim": claim.to_dict() if claim else None,
        }

    def record_question_answer(self, call_id: str, question_id: str, answer_note: str, agent_id: str = "agent_default", agent_response: str = "") -> Optional[Dict[str, Any]]:
        rec = self.questions.record_answer(call_id, question_id, answer_note, agent_response)
        if rec is None:
            return None
        # Refresh agent's claim record Q&A list
        qa_notes = self.questions.get_qa_notes(call_id)
        with self._lock:
            bucket = self.triage._agent_claims.get(agent_id, {})
            if call_id in bucket:
                bucket[call_id].qa_notes = qa_notes
        self.audit.log(
            event_type="question_answer_recorded",
            actor_id=agent_id,
            purpose="claim_intake_assistance",
            call_id=call_id,
            payload={"question_id": question_id, "answer_note": answer_note},
        )
        return rec.to_dict()

    def erase_caller_data(self, caller_id: str, requested_by: str = "dpdp_erasure_request") -> Dict[str, Any]:
        """Execute DPDP right-to-erasure across consent, caches, Q&A notes, triage queue, and claims."""
        ref = hash_identifier(caller_id)
        with self._lock:
            call_ids = [cid for cid, cref in self._caller_refs.items() if cref == ref]
            for cid in call_ids:
                self._caller_refs.pop(cid, None)
                self._baselines.pop(cid, None)
                self._call_entities.pop(cid, None)
                self._last_stress.pop(cid, None)
                self._call_transcripts.pop(cid, None)
        erased_consent = self.consent.erase_caller(caller_id)
        erased_questions = sum(self.questions.erase_call(cid) for cid in call_ids)
        erased_triage = sum(self.triage.erase_call(cid) for cid in call_ids)
        self.audit.log(
            event_type="dpdp_erasure_completed",
            actor_id=requested_by,
            purpose="claim_intake_assistance",
            call_id=None,
            payload={
                "caller_ref": ref,
                "calls_erased": len(call_ids),
                "consent_records_erased": erased_consent,
                "qa_records_erased": erased_questions,
                "triage_entries_erased": erased_triage,
            },
        )
        return {
            "caller_ref": ref,
            "calls_erased": len(call_ids),
            "consent_records_erased": erased_consent,
            "qa_records_erased": erased_questions,
            "triage_entries_erased": erased_triage,
        }

    def health(self) -> Dict[str, Any]:
        ok, bad_seq = self.audit.verify_integrity()
        return {
            "status": "ok",
            "model_status": {
                "hubert": self.hubert.load_status,
                "roberta": self.roberta.load_status,
            },
            "backends": {
                "stt": self.stt.active_backend,
                "hubert": self.hubert.backend,
                "roberta": self.roberta.backend,
                "translation": self.translator.backend,
                "rag": self.retriever.backend,
                "kafka": self.triage.kafka_mode,
                "redis": self.triage.redis_mode,
            },
            "governance": {
                "dpdp_consent_required": self.config.governance.require_explicit_consent,
                "human_review_only": self.config.governance.human_review_only,
                "automated_fraud_decisions": self.config.governance.automated_fraud_decisions,
                "audit_chain_valid": ok,
                "audit_first_bad_seq": bad_seq,
            },
            "policy_chunks_indexed": len(self.retriever.chunks),
            "metrics": self.triage.get_metrics(),
        }
