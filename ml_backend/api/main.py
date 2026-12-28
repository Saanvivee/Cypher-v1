"""FastAPI REST & WebSocket server for Cypher real-time insurance call analysis."""

from __future__ import annotations

import os
import io
import threading
import wave
from typing import List, Optional, Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from starlette.responses import JSONResponse
from ml_backend.api.auth import AUTH_REQUIRED, authenticate
from ml_backend.api import review_store
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ml_backend.audio.features import decode_wav_bytes
from ml_backend.config import get_config
from ml_backend.pipeline import CypherPipeline

config = get_config()
MAX_AUDIO_BYTES = 20 * 1024 * 1024
app = FastAPI(
    title="Cypher Real-Time Insurance ML API",
    version="0.1.0",
    description=(
        "Streaming STT, acoustic DSP (voice shakiness, tone change, ambient noise), "
        "HuBERT + RoBERTa multimodal emotion/stress triage, multilingual NLP, RAG policy retrieval, "
        "Kafka/Redis priority queueing, and DPDP-aligned governance. "
        "Human review only — no automated fraud decisions."
    ),
)



_owners = {}
_owners_lock = threading.Lock()


@app.middleware("http")
async def authenticate_api(request: Request, call_next):
    if AUTH_REQUIRED and request.url.path != "/health" and request.method != "OPTIONS":
        try:
            profile = await authenticate(request)
            request.state.profile = profile
            path = request.url.path
            if path.startswith(("/api/v1/audit", "/api/v1/privacy", "/api/v1/triage", "/api/v1/metrics")) and profile["role"] not in ("supervisor", "admin"):
                raise HTTPException(403, "Supervisor access required.")
            if path.startswith("/api/v1/claims/agent/") and path.rsplit("/", 1)[-1] != profile["id"] and profile["role"] not in ("supervisor", "admin"):
                raise HTTPException(403, "Cannot access another agent's claims.")
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    return await call_next(request)


def authorize_call(request: Request, call_id: str, agent_id: str, create: bool = False):
    if not AUTH_REQUIRED:
        return
    profile = request.state.profile
    if agent_id != profile["id"]:
        raise HTTPException(403, "Agent identity does not match the signed-in user.")
    with _owners_lock:
        owner = _owners.get(call_id)
        if owner is None and create:
            _owners[call_id] = profile["id"]
        elif owner != profile["id"]:
            raise HTTPException(403, "Call does not belong to this agent.")


app.add_middleware(
    CORSMiddleware,
    allow_origins=list(config.allowed_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

pipeline = CypherPipeline(
    config=config,
    enable_hf_load=os.getenv("CYPHER_ENABLE_HF_LOAD", "false").lower() == "true",
    enable_dense_rag=os.getenv("CYPHER_ENABLE_DENSE_RAG", "false").lower() == "true",
)


class ConsentRequest(BaseModel):
    call_id: str
    caller_id: str
    granted: bool
    purposes: List[str] = Field(
        default_factory=lambda: [
            "claim_intake_assistance",
            "call_transcription",
            "acoustic_stress_triage_human_review",
            "policy_retrieval",
        ]
    )
    language: str = "en"
    recorded_by: str = "agent"


class AnalyzeChunkRequest(BaseModel):
    call_id: str
    text: str
    speaker: str = "caller"
    agent_id: str = "agent_default"
    caller_id: str = "anonymous"
    claim_type: Optional[str] = None
    call_duration_seconds: int = 0
    wait_seconds: int = 0
    bypass_consent_for_demo: bool = False


class AnswerQuestionRequest(BaseModel):
    call_id: str
    question_id: str
    answer_note: str
    agent_response: str = ""
    agent_id: str = "agent_default"


class ReviewActionRequest(BaseModel):
    action: Literal["assign", "review", "escalate"]


class PolicySearchRequest(BaseModel):
    query: str
    claim_type: Optional[str] = None
    top_k: int = 3


@app.get("/health")
def health():
    return {
        **pipeline.health(),
        "audio_constraints": {
            "formats": ["PCM WAV (8-bit or 16-bit)"],
            "max_seconds": config.model.max_audio_seconds,
            "max_bytes": MAX_AUDIO_BYTES,
        },
    }


@app.post("/api/v1/consent")
def record_consent(req: ConsentRequest, request: Request):
    authorize_call(request, req.call_id, req.recorded_by, create=req.granted)
    try:
        return pipeline.record_consent(
            call_id=req.call_id,
            caller_id=req.caller_id,
            granted=req.granted,
            purposes=req.purposes,
            language=req.language,
            recorded_by=req.recorded_by,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/api/v1/consent/{call_id}")
def revoke_consent(call_id: str, request: Request):
    if AUTH_REQUIRED:
        authorize_call(request, call_id, request.state.profile["id"])
    rec = pipeline.consent.revoke_consent(call_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="Consent record not found")
    pipeline.audit.log("consent_revoked", "caller", "claim_intake_assistance", {"call_id": call_id}, call_id=call_id)
    return {"call_id": call_id, "revoked_at": rec.revoked_at, "granted": rec.granted}


@app.post("/api/v1/analyze-chunk")
def analyze_chunk(req: AnalyzeChunkRequest, request: Request):
    authorize_call(request, req.call_id, req.agent_id)
    if AUTH_REQUIRED and req.bypass_consent_for_demo:
        raise HTTPException(403, "Consent bypass is disabled.")
    try:
        return pipeline.process_segment(
            call_id=req.call_id,
            text=req.text,
            speaker=req.speaker,
            agent_id=req.agent_id,
            caller_id=req.caller_id,
            claim_type=req.claim_type,
            call_duration_seconds=req.call_duration_seconds,
            wait_seconds=req.wait_seconds,
            bypass_consent_for_demo=req.bypass_consent_for_demo,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/v1/analyze-audio")
async def analyze_audio(
    request: Request,
    audio: UploadFile = File(...),
    call_id: str = Form(...),
    transcript_hint: str = Form(""),
    language_hint: Optional[str] = Form(None),
    speaker: str = Form("caller"),
    agent_id: str = Form("agent_default"),
    caller_id: str = Form("anonymous"),
    claim_type: Optional[str] = Form(None),
    call_duration_seconds: int = Form(0),
    bypass_consent_for_demo: bool = Form(False),
):
    authorize_call(request, call_id, agent_id)
    if AUTH_REQUIRED and bypass_consent_for_demo:
        raise HTTPException(403, "Consent bypass is disabled.")
    raw = await audio.read(MAX_AUDIO_BYTES + 1)
    if len(raw) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio exceeds the upload size limit.")
    try:
        with wave.open(io.BytesIO(raw), "rb") as wav:
            if wav.getframerate() <= 0 or wav.getnframes() <= 0:
                raise ValueError("Audio must contain samples at a positive sample rate.")
            if wav.getnframes() / wav.getframerate() > config.model.max_audio_seconds:
                raise ValueError("Audio exceeds the configured duration limit.")
        samples, sr = decode_wav_bytes(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid PCM WAV audio: {exc}") from exc
    try:
        return pipeline.process_segment(
            call_id=call_id,
            text=transcript_hint or None,
            waveform=samples,
            sample_rate=sr,
            language_hint=language_hint,
            speaker=speaker,
            agent_id=agent_id,
            caller_id=caller_id,
            claim_type=claim_type,
            call_duration_seconds=call_duration_seconds,
            bypass_consent_for_demo=bypass_consent_for_demo,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/v1/questions/answer")
def answer_question(req: AnswerQuestionRequest, request: Request):
    authorize_call(request, req.call_id, req.agent_id)
    updated = pipeline.record_question_answer(
        call_id=req.call_id,
        question_id=req.question_id,
        answer_note=req.answer_note,
        agent_response=req.agent_response,
        agent_id=req.agent_id,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Question not found for call")
    return updated


@app.get("/api/v1/claims/agent/{agent_id}")
def get_agent_claims(agent_id: str):
    return {"agent_id": agent_id, "claims": pipeline.triage.get_agent_claims(agent_id)}


@app.get("/api/v1/triage/queue")
async def get_triage_queue(request: Request, limit: int = 50):
    queue = pipeline.triage.get_queue(limit=max(1, min(limit, 100)))
    reviews, available = [], False
    if AUTH_REQUIRED:
        try:
            reviews = await review_store.read_reviews(request, [str(item["call_id"]) for item in queue])
            available = True
        except HTTPException:
            pass
    return {"queue": queue, "metrics": pipeline.triage.get_metrics(),
            "reviews": reviews, "review_actions_available": available}


@app.post("/api/v1/triage/calls/{call_id}/review")
async def review_call(call_id: str, req: ReviewActionRequest, request: Request):
    if not AUTH_REQUIRED:
        raise HTTPException(503, "Persistent review actions require authenticated Supabase.")
    if not 1 <= len(call_id) <= 200:
        raise HTTPException(400, "Invalid conversation ID.")
    if pipeline.triage.get_call_context(call_id) is None:
        raise HTTPException(404, "No recorded context is available for this call.")
    return await review_store.apply_review(request, call_id, req.action)


@app.get("/api/v1/triage/calls/{call_id}")
def get_triage_call_context(call_id: str):
    record = pipeline.triage.get_call_context(call_id)
    if record is None:
        raise HTTPException(404, "No recorded context is available for this call.")
    return {"claim": record}


@app.post("/api/v1/policy/search")
def policy_search(req: PolicySearchRequest):
    results = pipeline.retriever.retrieve(req.query, claim_type=req.claim_type, top_k=req.top_k)
    return {"backend": pipeline.retriever.backend, "results": [r.to_dict() for r in results]}


@app.get("/api/v1/audit")
def get_audit(call_id: Optional[str] = None, limit: int = 50):
    ok, bad_seq = pipeline.audit.verify_integrity()
    return {"chain_valid": ok, "first_bad_seq": bad_seq, "events": pipeline.audit.recent(limit=limit, call_id=call_id)}


@app.delete("/api/v1/privacy/erase/{caller_id}")
def erase_caller(caller_id: str):
    return pipeline.erase_caller_data(caller_id)


@app.get("/api/v1/metrics")
def get_metrics():
    return pipeline.triage.get_metrics()


@app.websocket("/ws/live-call/{call_id}")
async def live_call_ws(websocket: WebSocket, call_id: str):
    if AUTH_REQUIRED:
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        while True:
            msg = await websocket.receive_json()
            if msg.get("type") == "consent":
                resp = pipeline.record_consent(
                    call_id=call_id,
                    caller_id=str(msg.get("caller_id", "anonymous")),
                    granted=bool(msg.get("granted", False)),
                    purposes=msg.get("purposes", ["claim_intake_assistance", "call_transcription", "acoustic_stress_triage_human_review", "policy_retrieval"]),
                    language=str(msg.get("language", "en")),
                    recorded_by=str(msg.get("agent_id", "agent_default")),
                )
                await websocket.send_json({"type": "consent_ack", "data": resp})
            elif msg.get("type") == "segment":
                try:
                    result = pipeline.process_segment(
                        call_id=call_id,
                        text=msg.get("text"),
                        speaker=str(msg.get("speaker", "caller")),
                        agent_id=str(msg.get("agent_id", "agent_default")),
                        caller_id=str(msg.get("caller_id", "anonymous")),
                        claim_type=msg.get("claim_type"),
                        call_duration_seconds=int(msg.get("call_duration_seconds", 0)),
                        bypass_consent_for_demo=bool(msg.get("bypass_consent_for_demo", False)),
                    )
                    await websocket.send_json({"type": "analysis", "data": result})
                except PermissionError as exc:
                    await websocket.send_json({"type": "error", "code": "CONSENT_REQUIRED", "detail": str(exc)})
            elif msg.get("type") == "answer":
                updated = pipeline.record_question_answer(
                    call_id=call_id,
                    question_id=str(msg.get("question_id", "")),
                    answer_note=str(msg.get("answer_note", "")),
                    agent_id=str(msg.get("agent_id", "agent_default")),
                )
                await websocket.send_json({"type": "answer_ack", "data": updated})
    except WebSocketDisconnect:
        return
