# Cypher — Real-Time Emotion-Aware Insurance Claims Triage

Cypher analyzes live insurance claim calls to assist human agents with:
- Real-time Speech-to-Text (`faster-whisper` / `whisper`) + WER/CER evaluation harness
- Real acoustic DSP extraction (pitch/F0 variance, jitter & shimmer voice shakiness, speech rate, pause ratio, RMS volume variance, spectral flatness, SNR/ambient noise floor, and speaker-baseline tone-change delta)
- Multilingual language detection & translation (English + Hindi/Marathi/Tamil/Telugu/Bengali/Kannada/Gujarati)
- HuBERT speech-feature + acoustic DSP classifier and (XLM-)RoBERTa transcript-embedding classifier with reliability-weighted multimodal fusion
- Automated RAG policy retrieval (`BM25` + optional `sentence-transformers` + `FAISS`) and contextual follow-up question generation with agent Q&A answer note recording
- Weighted human-in-the-loop triage queue (Kafka + Redis sorted sets, with automatic in-memory fallback for local dev) and per-agent claims list
- DPDP Act 2023 governance: explicit consent gate, Indian/general PII redaction (Aadhaar, PAN, phone, email, card, IFSC), SHA-256 hash-chained audit logging, right-to-erasure endpoint, and **strict human-review-only guardrails (no automated fraud decisions)**

> **Honest status note:** The existing React frontend (`src/`) and Supabase Edge Functions (`supabase/functions/`) remain intact as a demo UI with an optional bridge ([`src/lib/mlApi.ts`](src/lib/mlApi.ts)). The Python ML architecture, training scripts, UnitLab manifest loader, evaluation harness, DSP extractor, RAG, Kafka/Redis triage, FastAPI server, and DPDP governance in [`ml_backend/`](ml_backend/) are fully implemented and unit-tested. Achieving real-world benchmarks (e.g., target **11.4% WER**, **0.81 macro-F1**, **1.8 s p95 latency**, or intake-time reduction on **4,800 UnitLab-annotated call segments**) requires supplying labeled audio data and running GPU fine-tuning with `training/train_hubert.py` and `training/train_roberta.py`.

## Architecture

```text
Audio / Transcript Stream
   │
   ▼
DPDP Consent Gate & PII Redaction (Aadhaar/PAN/Phone/Email/Card/IFSC)
   │
   ├──► Streaming STT (faster-whisper / whisper) ──► WER/CER Eval
   ├──► Acoustic DSP (F0, Jitter, Shimmer, SNR, Tone Δ) ──► HuBERT Classifier
   └──► Multilingual Detect & Translate ──► XLM-RoBERTa Classifier
                                               │
                                               ▼
                        Reliability-Weighted Multimodal Fusion
                  (decision_mode="human_review_only", no auto-fraud)
                                               │
                 ┌─────────────────────────────┴──────────────────────────────┐
                 ▼                                                            ▼
    RAG Policy Retriever (BM25/FAISS)                           Weighted Triage Queue
    & Contextual Q&A Recorder                                   (Kafka + Redis Sorted Set)
                 │                                                            │
                 └──────────────► Per-Agent Claims List ◄─────────────────────┘
                                               │
                                               ▼
                              SHA-256 Hash-Chained Audit Log
```

## Quick Start

### 1. Run unit tests (lightweight, works without GPU/Docker)

```powershell
cd Cypher-v1
python -m unittest discover -s ml_backend/tests -v
```

### 2. Run the FastAPI ML backend locally

```powershell
python -m pip install -r ml_backend/requirements.txt
uvicorn ml_backend.api.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://localhost:8000/docs`

### 3. Run full stack with Apache Kafka & Redis (Docker)

```powershell
docker compose up --build
```

### 4. Run frontend

```powershell
npm install
npm run dev
```

Copy `.env.example` to `.env` and set `VITE_ML_API_URL=http://localhost:8000` (plus your Supabase credentials).

## Training & Evaluation (UnitLab 4,800-segment workflow)

1. Export annotated call segments from UnitLab as `.jsonl`, `.json`, or `.csv` with columns:
   `segment_id, call_id, audio_path, transcript, reference_transcript, language, emotion, stress_label, speaker, claim_type, duration_seconds`
2. Install full ML stack (Python 3.11/3.12 + CUDA GPU recommended):
   ```bash
   pip install -r ml_backend/requirements-ml.txt
   ```
3. Train HuBERT speech-feature + DSP classifier (grouped call-level split prevents leakage):
   ```bash
   python -m ml_backend.training.train_hubert --manifest data/unitlab_4800.jsonl --output ml_backend/artifacts/hubert_emotion.pt
   ```
4. Train (XLM-)RoBERTa transcript emotion classifier:
   ```bash
   python -m ml_backend.training.train_roberta --manifest data/unitlab_4800.jsonl --output ml_backend/artifacts/roberta_emotion.pt
   ```
5. Evaluate macro-F1, per-class F1, confusion matrix, corpus WER, and p50/p95/p99 latency vs the 1.8 s SLO:
   ```bash
   python -m ml_backend.training.evaluate --manifest data/unitlab_4800.jsonl --enable-hf-load --output reports/eval.json
   ```
   To smoke-test the schema without real audio yet:
   ```bash
   python -m ml_backend.training.evaluate --create-sample
   ```

## Key API Endpoints

- `GET /health` — active backends, audit chain validity, latency percentiles
- `POST /api/v1/consent` / `DELETE /api/v1/consent/{call_id}` — DPDP consent grant & revocation
- `POST /api/v1/analyze-chunk` — analyze transcript segment
- `POST /api/v1/analyze-audio` — upload PCM WAV audio for acoustic DSP + HuBERT + STT + RAG
- `POST /api/v1/questions/answer` — record agent-noted client answers against suggested questions
- `GET /api/v1/claims/agent/{agent_id}` — prioritized claims list per agent (with Q&A notes & human-review flags)
- `GET /api/v1/triage/queue` — weighted Redis/in-memory priority queue
- `POST /api/v1/policy/search` — policy handbook RAG search
- `GET /api/v1/audit` — verify SHA-256 hash chain & inspect redacted audit logs
- `DELETE /api/v1/privacy/erase/{caller_id}` — DPDP right to erasure
- `WS /ws/live-call/{call_id}` — real-time bidirectional call streaming
