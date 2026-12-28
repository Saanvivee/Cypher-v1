"""API contract checks for advertised audio constraints and upload validation."""
import io
import wave
from types import SimpleNamespace

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
pytest.importorskip("multipart")
from fastapi.testclient import TestClient
from ml_backend.api import main


def wav_bytes(seconds=0.1):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(b"\x00\x00" * int(16000 * seconds))
    return stream.getvalue()


def test_audio_limits_are_published_and_enforced(monkeypatch):
    monkeypatch.setattr(main, "AUTH_REQUIRED", False)
    monkeypatch.setattr(main, "pipeline", SimpleNamespace(
        health=lambda: {"status": "ok"},
        process_segment=lambda **kwargs: {"call_id": kwargs["call_id"]},
    ))
    with TestClient(main.app) as client:
        limits = client.get("/health").json()["audio_constraints"]
        assert limits["max_bytes"] == main.MAX_AUDIO_BYTES
        assert limits["max_seconds"] == main.config.model.max_audio_seconds
        def upload(data):
            return client.post("/api/v1/analyze-audio", data={"call_id": "test"},
                               files={"audio": ("sample.wav", data, "audio/wav")})
        assert upload(wav_bytes()).status_code == 200
        assert upload(b"not a wav").status_code == 400
        assert upload(wav_bytes(main.config.model.max_audio_seconds + 0.1)).status_code == 400
        monkeypatch.setattr(main, "MAX_AUDIO_BYTES", 32)
        assert upload(wav_bytes()).status_code == 413
