"""API integration checks for consent, ownership and saved answers."""
import os
import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

os.environ.setdefault("CYPHER_STT_BACKEND", "mock")

from fastapi.testclient import TestClient
from ml_backend.api import main
from ml_backend.pipeline import CypherPipeline


def test_consent_and_answer_round_trip(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "pipeline", CypherPipeline(audit_log_path=tmp_path / "audit.jsonl"))
    monkeypatch.setattr(main, "AUTH_REQUIRED", True)
    monkeypatch.setattr(main, "_owners", {})

    async def authenticate(request):
        from fastapi import HTTPException
        identity = request.headers.get("authorization")
        if identity not in ("Bearer agent-a", "Bearer agent-b", "Bearer supervisor"):
            raise HTTPException(401, "Token required")
        return {"id": identity.split()[-1], "role": "supervisor" if identity == "Bearer supervisor" else "agent"}

    monkeypatch.setattr(main, "authenticate", authenticate)
    with TestClient(main.app) as client:
        a = {"Authorization": "Bearer agent-a"}
        b = {"Authorization": "Bearer agent-b"}
        segment = {"call_id": "test-call", "caller_id": "caller", "agent_id": "agent-a", "text": "My car was damaged", "claim_type": "auto"}
        assert client.post("/api/v1/analyze-chunk", json=segment).status_code == 401
        assert client.post("/api/v1/analyze-chunk", json=segment, headers=a).status_code == 403
        consent = {"call_id": "test-call", "caller_id": "caller", "granted": True, "recorded_by": "agent-a"}
        assert client.post("/api/v1/consent", json=consent, headers=a).status_code == 200
        result = client.post("/api/v1/analyze-chunk", json=segment, headers=a)
        assert result.status_code == 200, result.text
        question = result.json()["questions"][0]
        answer = {"call_id": "test-call", "question_id": question["id"], "agent_id": "agent-a",
                  "answer_note": "Everyone is safe", "agent_response": "Thank you for confirming."}
        assert client.post("/api/v1/questions/answer", json=answer, headers=b).status_code == 403
        saved = client.post("/api/v1/questions/answer", json=answer, headers=a)
        assert saved.status_code == 200
        assert saved.json()["agent_response"] == "Thank you for confirming."
        assert client.get("/api/v1/claims/agent/agent-a", headers=b).status_code == 403
        assert client.get("/api/v1/audit", headers=a).status_code == 403
        assert client.get("/api/v1/triage/calls/test-call", headers=a).status_code == 403
        context = client.get("/api/v1/triage/calls/test-call", headers={"Authorization": "Bearer supervisor"})
        assert context.status_code == 200
        assert context.json()["claim"]["transcript_excerpt"]
        assert client.get("/api/v1/triage/calls/missing", headers={"Authorization": "Bearer supervisor"}).status_code == 404
        assert client.delete("/api/v1/consent/test-call", headers=a).status_code == 200
        assert client.post("/api/v1/analyze-chunk", json=segment, headers=a).status_code == 403
