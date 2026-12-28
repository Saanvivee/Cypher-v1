"""Verify real inference metadata and redacted transcript timing contracts."""
import math
from types import SimpleNamespace

from ml_backend.pipeline import CypherPipeline


def test_analysis_returns_backend_labels_and_redacted_segments(tmp_path):
    pipeline = CypherPipeline(audit_log_path=tmp_path / "audit.jsonl")
    pipeline.stt = SimpleNamespace(transcribe=lambda *args, **kwargs: SimpleNamespace(
        text="Email alice@example.com", language="en", backend="test_stt", latency_ms=1,
        segments=[{"start": 0.0, "end": 0.4, "text": "Email alice@example.com"}],
    ))
    pipeline.record_consent("test", "caller", True, ["claim_intake_assistance"])
    audio = [0.2 * math.sin(2 * math.pi * 160 * n / 16000) for n in range(8000)]
    result = pipeline.process_segment(call_id="test", waveform=audio, sample_rate=16000)
    assert result["model_predictions"]["speech"]["backend"] == result["stress"]["model_backends"]["speech"]
    assert result["model_predictions"]["text"]["backend"] == result["stress"]["model_backends"]["text"]
    assert result["stt"]["segments"][0]["start"] == 0
    assert "alice@example.com" not in result["stt"]["segments"][0]["text"]
