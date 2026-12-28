"""Unit and integration tests for Cypher ML backend."""

from __future__ import annotations

import math
import struct
import tempfile
import unittest
import wave
from io import BytesIO
from pathlib import Path

from ml_backend.audio.features import decode_wav_bytes, extract_acoustic_features, update_speaker_baseline
from ml_backend.audio.stt import compute_cer, compute_corpus_wer, compute_wer
from ml_backend.config import POLICIES_DIR
from ml_backend.governance.dpdp import AuditLogger, ConsentRegistry, redact_pii
from ml_backend.nlp.multilingual import analyze_transcript_multilingual, detect_language
from ml_backend.pipeline import CypherPipeline
from ml_backend.rag.policy_retriever import PolicyRetriever
from ml_backend.training.evaluate import compute_classification_metrics, evaluate_manifest
from ml_backend.training.unitlab_loader import load_unitlab_segments, stratified_call_split, write_synthetic_schema_sample


def _synth_wave(freq_hz: float = 160.0, duration_s: float = 1.5, sr: int = 16000, vibrato_hz: float = 0.0, vibrato_depth: float = 0.0, noise_amp: float = 0.005):
    import random

    rng = random.Random(7)
    n = int(sr * duration_s)
    samples = []
    phase = 0.0
    for i in range(n):
        t = i / sr
        f = freq_hz * (1.0 + vibrato_depth * math.sin(2.0 * math.pi * vibrato_hz * t))
        phase += 2.0 * math.pi * f / sr
        # Simple voiced amplitude envelope with slight noise floor
        env = 0.55 if (i % int(sr * 0.45)) < int(sr * 0.35) else 0.02
        s = env * math.sin(phase) + noise_amp * (rng.random() * 2.0 - 1.0)
        samples.append(max(-1.0, min(1.0, s)))
    return samples


def _encode_wav_bytes(samples, sr: int = 16000) -> bytes:
    buf = BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        raw = struct.pack(f"<{len(samples)}h", *[int(s * 32767) for s in samples])
        wf.writeframes(raw)
    return buf.getvalue()


class TestAcousticDSP(unittest.TestCase):
    def test_clean_vs_shaky_and_noisy_voice(self):
        clean = _synth_wave(freq_hz=150.0, duration_s=1.8, noise_amp=0.002)
        shaky = _synth_wave(freq_hz=230.0, duration_s=1.8, vibrato_hz=6.0, vibrato_depth=0.10, noise_amp=0.08)

        f_clean = extract_acoustic_features(clean, sample_rate=16000)
        baseline = update_speaker_baseline(None, f_clean)
        f_shaky = extract_acoustic_features(shaky, sample_rate=16000, speaker_baseline=baseline)

        self.assertGreater(f_shaky.shakiness_score, f_clean.shakiness_score)
        self.assertGreater(f_shaky.tone_change_delta, 0.15)
        self.assertLess(f_shaky.snr_db, f_clean.snr_db)
        self.assertEqual(len(f_clean.feature_vector), 12)

    def test_wav_roundtrip(self):
        orig = _synth_wave(freq_hz=180.0, duration_s=0.3)
        wav = _encode_wav_bytes(orig, sr=16000)
        decoded, sr = decode_wav_bytes(wav)
        self.assertEqual(sr, 16000)
        self.assertEqual(len(decoded), len(orig))


class TestSTTMetrics(unittest.TestCase):
    def test_wer_and_cer(self):
        res = compute_wer("My car had an accident on highway ten", "my car had accident on highway 10")
        self.assertGreater(res["wer"], 0.0)
        self.assertEqual(res["deletions"], 1)
        self.assertEqual(res["substitutions"], 1)
        corpus = compute_corpus_wer([("hello world", "hello world"), ("claim number", "claim")])
        self.assertAlmostEqual(corpus["corpus_wer"], 0.25, places=4)
        self.assertGreater(compute_cer("policy", "polisy"), 0.0)


class TestDPDPGovernance(unittest.TestCase):
    def test_pii_redaction(self):
        txt = "My Aadhaar is 1234 5678 9012, PAN ABCDE1234F, email a@b.com, phone +91-9876543210"
        red, counts = redact_pii(txt)
        self.assertNotIn("1234 5678 9012", red)
        self.assertNotIn("ABCDE1234F", red)
        self.assertNotIn("a@b.com", red)
        self.assertIn("AADHAAR", counts)
        self.assertIn("PAN", counts)
        self.assertIn("EMAIL", counts)
        self.assertIn("PHONE", counts)

    def test_consent_and_hash_chain(self):
        reg = ConsentRegistry()
        reg.record_consent("c1", "caller-1", True, ["claim_intake_assistance"])
        self.assertTrue(reg.check("c1", "claim_intake_assistance"))
        self.assertFalse(reg.check("c1", "quality_assurance"))
        reg.revoke_consent("c1")
        self.assertFalse(reg.check("c1", "claim_intake_assistance"))

        with tempfile.TemporaryDirectory() as tmp:
            log_path = Path(tmp) / "audit.jsonl"
            audit = AuditLogger(log_path=log_path, redact=True)
            audit.log("evt1", "agent_1", "claim_intake_assistance", {"note": "email test@example.com"}, call_id="c1")
            audit.log("evt2", "agent_1", "claim_intake_assistance", {"note": "ok"}, call_id="c1")
            self.assertTrue(audit.verify_integrity()[0])
            self.assertNotIn("test@example.com", log_path.read_text(encoding="utf-8"))
            # Tamper with the first event and confirm verification catches it.
            audit._events[0].payload["note"] = "tampered"
            ok, bad_seq = audit.verify_integrity()
            self.assertFalse(ok)
            self.assertEqual(bad_seq, 1)


class TestMultilingualAndRAG(unittest.TestCase):
    def test_hindi_detection_and_translation(self):
        text = "मेरा एक्सीडेंट हो गया है और मुझे अस्पताल जाना है"
        self.assertEqual(detect_language(text), "hi")
        res = analyze_transcript_multilingual(text)
        self.assertEqual(res.detected_language, "hi")
        self.assertIn("accident", res.translated_text.lower())
        self.assertIn("hospital", res.urgency_indicators)
        self.assertEqual(res.claim_type_hint, "auto")

    def test_policy_rag_retrieval(self):
        retriever = PolicyRetriever(POLICIES_DIR)
        self.assertGreaterEqual(len(retriever.chunks), 4)
        hits = retriever.retrieve("emergency hospitalization prior authorization", claim_type="health", top_k=2)
        self.assertEqual(hits[0].claim_type, "health")


class TestEndToEndPipeline(unittest.TestCase):
    def test_agent_turn_does_not_change_caller_triage(self):
        with tempfile.TemporaryDirectory() as tmp:
            pipe = CypherPipeline(audit_log_path=Path(tmp) / "audit.jsonl")
            pipe.record_consent("turns", "caller", True, ["claim_intake_assistance"], recorded_by="agent")
            caller = pipe.process_segment(
                "turns", text="My car was damaged.", waveform=_synth_wave(),
                speaker="caller", agent_id="agent", caller_id="caller",
            )
            queue_before = pipe.triage.get_queue()
            stress_before = pipe._last_stress["turns"]
            agent = pipe.process_segment(
                "turns", text="आपकी मदद कैसे करूँ?", waveform=_synth_wave(freq_hz=240),
                speaker="agent", agent_id="agent", caller_id="caller",
            )
            self.assertEqual(agent["transcript_text"], "आपकी मदद कैसे करूँ?")
            self.assertIsNone(agent["claim"])
            self.assertEqual(agent["questions"], [])
            self.assertEqual(pipe.triage.get_queue(), queue_before)
            self.assertEqual(pipe._last_stress["turns"], stress_before)
            self.assertEqual(caller["transcript_text"], "My car was damaged.")

    def test_full_pipeline_consent_guardrail_qa_claims_erasure(self):
        with tempfile.TemporaryDirectory() as tmp:
            pipe = CypherPipeline(audit_log_path=Path(tmp) / "audit.jsonl")

            # Must block processing without explicit DPDP consent.
            with self.assertRaises(PermissionError):
                pipe.process_segment(call_id="call_99", text="My car crashed!", agent_id="ag_1", caller_id="u_99")

            # Grant consent, process shaky distressed audio + text.
            pipe.record_consent(
                call_id="call_99",
                caller_id="u_99",
                granted=True,
                purposes=["claim_intake_assistance", "call_transcription", "acoustic_stress_triage_human_review", "policy_retrieval"],
                language="en",
                recorded_by="ag_1",
            )
            shaky_wave = _synth_wave(freq_hz=235.0, duration_s=1.2, vibrato_hz=5.5, vibrato_depth=0.09, noise_amp=0.03)
            out = pipe.process_segment(
                call_id="call_99",
                text="There was a terrible accident on the highway, someone is injured and at the hospital! Policy number POL-AUTO-7712.",
                waveform=shaky_wave,
                sample_rate=16000,
                speaker="caller",
                agent_id="ag_1",
                caller_id="u_99",
                call_duration_seconds=240,
            )

            # Safety invariant: never automated fraud decisions.
            self.assertEqual(out["stress"]["decision_mode"], "human_review_only")
            self.assertFalse(out["stress"]["automated_fraud_decision"])
            self.assertFalse(out["scoring"]["automated_fraud_decision"])
            self.assertTrue(out["meets_latency_slo"])
            self.assertGreater(len(out["questions"]), 0)
            self.assertIsNotNone(out["acoustic"])

            # Record agent answer note against first suggested question.
            q_id = out["questions"][0]["id"]
            ans = pipe.record_question_answer("call_99", q_id, "Caller is safe at City Hospital ER.", agent_id="ag_1")
            self.assertIsNotNone(ans)
            self.assertTrue(ans["is_answered"])

            # Agent claims list includes this claim + recorded Q&A note.
            claims = pipe.triage.get_agent_claims("ag_1")
            self.assertEqual(len(claims), 1)
            self.assertTrue(any(q["answer_note"] == "Caller is safe at City Hospital ER." for q in claims[0]["qa_notes"]))
            context = pipe.triage.get_call_context("call_99")
            self.assertIsNotNone(context)
            self.assertTrue(context["transcript_excerpt"])
            self.assertNotIn("POL-AUTO-7712", " ".join(context["transcript_excerpt"]))
            self.assertIsNone(pipe.triage.get_call_context("missing_call"))

            # Triage queue returns prioritized items.
            q = pipe.triage.get_queue()
            self.assertEqual(len(q), 1)
            self.assertEqual(q[0]["position"], 1)

            # Audit integrity valid.
            self.assertTrue(pipe.audit.verify_integrity()[0])

            # Right to erasure removes records cleanly.
            erased = pipe.erase_caller_data("u_99")
            self.assertEqual(erased["calls_erased"], 1)
            self.assertEqual(len(pipe.triage.get_agent_claims("ag_1")), 0)


class TestUnitLabTrainingHarness(unittest.TestCase):
    def test_synthetic_loader_split_and_eval(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest = Path(tmp) / "sample.jsonl"
            write_synthetic_schema_sample(manifest, num_segments=40)
            segs = load_unitlab_segments(manifest)
            self.assertEqual(len(segs), 40)
            train, val, test = stratified_call_split(segs)
            # Ensure zero call_id leakage across splits.
            tr_c, va_c, te_c = {s.call_id for s in train}, {s.call_id for s in val}, {s.call_id for s in test}
            self.assertTrue(tr_c.isdisjoint(va_c))
            self.assertTrue(tr_c.isdisjoint(te_c))
            self.assertTrue(va_c.isdisjoint(te_c))

            report = evaluate_manifest(manifest)
            self.assertIn("macro_f1", report["classification"])
            self.assertIn("corpus_wer", report["stt_wer"])
            self.assertIn("p95", report["latency_ms"])

    def test_metrics_math(self):
        m = compute_classification_metrics([0, 1, 2, 0, 1, 2], [0, 1, 2, 0, 2, 2], num_classes=3)
        self.assertAlmostEqual(m["accuracy"], 5 / 6, places=4)


if __name__ == "__main__":
    unittest.main()
