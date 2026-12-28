"""Review actions require supervisor authorization and a recorded conversation."""
from types import SimpleNamespace

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
pytest.importorskip("multipart")
from fastapi import HTTPException
from fastapi.testclient import TestClient
from ml_backend.api import main


def test_review_actions_require_supervisor_and_storage(monkeypatch):
    async def authenticate(request):
        role = request.headers.get("authorization", "").removeprefix("Bearer ")
        if role not in ("agent", "supervisor"):
            raise HTTPException(401, "Token required")
        return {"id": role, "role": role}

    async def read_reviews(request, ids):
        return [{"call_id": ids[0], "status": "reviewed"}] if ids else []

    async def apply_review(request, call_id, action):
        return {"call_id": call_id, "status": "reviewed", "action": action}

    triage = SimpleNamespace(
        get_call_context=lambda cid: {"call_id": cid} if cid == "known" else None,
        get_queue=lambda limit: [{"call_id": "known"}],
        get_metrics=lambda: {},
    )
    monkeypatch.setattr(main, "AUTH_REQUIRED", True)
    monkeypatch.setattr(main, "authenticate", authenticate)
    monkeypatch.setattr(main, "pipeline", SimpleNamespace(triage=triage))
    monkeypatch.setattr(main.review_store, "read_reviews", read_reviews)
    monkeypatch.setattr(main.review_store, "apply_review", apply_review)
    with TestClient(main.app) as client:
        url = "/api/v1/triage/calls/known/review"
        supervisor = {"Authorization": "Bearer supervisor"}
        assert client.post(url, json={"action": "review"}).status_code == 401
        assert client.post(url, json={"action": "review"}, headers={"Authorization": "Bearer agent"}).status_code == 403
        assert client.post(url, json={"action": "invalid"}, headers=supervisor).status_code == 422
        assert client.post(url.replace("known", "missing"), json={"action": "review"}, headers=supervisor).status_code == 404
        assert client.post(url, json={"action": "review"}, headers=supervisor).json()["status"] == "reviewed"
        queue = client.get("/api/v1/triage/queue", headers=supervisor).json()
        assert queue["review_actions_available"] and queue["reviews"][0]["status"] == "reviewed"
