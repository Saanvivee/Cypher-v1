# Cypher

## Setup for the current console

The workspace includes a React console and a separate FastAPI service. The Vercel site must be rebuilt with the environment variables below. Changes in this checkout do not automatically deploy to Vercel or GitHub.

### Cloud authentication

1. Create a Supabase project. Run every SQL file in `supabase/migrations` in filename order in the SQL Editor. The role guard prevents self-assignment of supervisor privileges. Assign supervisor roles through the SQL Editor or a trusted service role.
2. In Vercel, open the project for `https://cypher-gamma-ten.vercel.app`, then Settings → Environment Variables. Set `VITE_SUPABASE_URL` to the project URL and `VITE_SUPABASE_ANON_KEY` to its public anon or publishable key. Select Production and any Preview environments you use. Never put a service role key in a Vite variable.
3. In Supabase, enable the email provider under Authentication → Providers. In Authentication → URL Configuration, set Site URL and add `https://cypher-gamma-ten.vercel.app` to Redirect URLs. Add preview origins separately if needed.
4. Redeploy in Vercel so Vite reads the variables at build time. Set the project root to the directory containing `package.json`, build command to `npm run build`, and output directory to `dist`. Confirm the email when creating an account if email confirmation is enabled.
5. Run `npm ci`, then `npm run dev` for local development. A standalone preview can explicitly set `VITE_ENABLE_LOCAL_PREVIEW=true`. Its browser-local accounts are for testing only.

### Live transcription and ML

For local API transcription, install Python 3.11 or 3.12 and run the following from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ml_backend/requirements-stt.txt
$env:CYPHER_STT_BACKEND = "faster_whisper"
.\.venv\Scripts\python.exe -m uvicorn ml_backend.api.main:app --host 127.0.0.1 --port 8000
```

The first Whisper startup downloads model weights. Set `VITE_ML_API_URL=http://localhost:8000` in a frontend `.env.local` for local development and restart Vite. Browser speech recognition runs live where supported. If it is unavailable or fails, the console submits short audio segments to the configured API. Without a working speech recognizer or Whisper model, audio can still be scored locally and transcripts can be entered manually. The lightweight requirements alone do not install Whisper. Check `/health` for the active backend.

For a hosted deployment, deploy the API behind HTTPS and set `VITE_ML_API_URL` to its public URL before building. On the API server set `CYPHER_REQUIRE_AUTH=true`, `CYPHER_SUPABASE_URL`, `CYPHER_SUPABASE_ANON_KEY`, and `CYPHER_CORS_ORIGINS` to the exact frontend origin. The API validates Supabase sessions and restricts call and claim access to the owning agent. Local unauthenticated API mode is for development only. Authenticated mode disables the unauthenticated WebSocket endpoint. The API holds call ownership and claims in memory, so use one worker until a shared persistent store is integrated.

### Using the console

Obtain the caller's consent, check the consent box and select **Start microphone**. The browser asks for microphone permission. Select Caller or Agent when the speaker changes. Transcripts appear after speech pauses, with caller voice estimates and suggested questions. Stop to download the WAV. The microphone captures the selected local input device. A telephony or meeting integration is needed to capture remote call audio directly.

Agents can record caller answers and their own responses against each question. Policy references use the bundled demonstration handbook. Confirm actual policy terms before responding. Voice scores are heuristic estimates affected by noise, microphones and language. Use them for human review only. Recordings remain in browser memory until downloaded. Claim notes are cached in the current browser tab session. The API's in-memory claims and consent records do not survive restart. Production use requires durable storage, retention controls and a security review.

### Verification

Run `npm run typecheck`, `npm run build`, `npm run lint` and `python -m pytest ml_backend/tests -q`. Real microphone permissions, Supabase email delivery and the hosted API must also be verified in the deployed environment.


Real-time insurance claims intelligence for live calls: acoustic and lexical stress scoring, multilingual policy RAG, and human-in-the-loop triage.

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-2.2%2B-EE4C2C?style=flat-square&logo=pytorch&logoColor=white)
![HuBERT](https://img.shields.io/badge/Speech_Model-HuBERT-0A66C2?style=flat-square)
![RoBERTa](https://img.shields.io/badge/NLP_Model-XLM--RoBERTa-F59E0B?style=flat-square)
![FastAPI](https://img.shields.io/badge/API-FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white)
![Kafka](https://img.shields.io/badge/Streaming-Apache_Kafka-231F20?style=flat-square&logo=apachekafka&logoColor=white)
![Redis](https://img.shields.io/badge/Queue-Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![React](https://img.shields.io/badge/Frontend-React_18-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/Language-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Database-Supabase-3ECF8E?style=flat-square&logo=supabase&logoColor=white)
![Docker](https://img.shields.io/badge/Infra-Docker-2496ED?style=flat-square&logo=docker&logoColor=white)

## Overview

Cypher assists insurance claims agents during live calls by combining streaming speech-to-text, acoustic voice-stress signal extraction, multimodal emotion classification, multilingual translation, policy-grounded question generation, and weighted triage routing. Agents can capture client answers directly against suggested questions, review each claim's full history inside a dedicated Agent Claims workspace, and escalate high-stress cases to human supervisors under strict DPDP-aligned governance.

## Architecture & Data Flow

```mermaid
flowchart TD
    A["Live Call Audio / Transcript Stream (Mic, WAV, WebSocket)"] --> B["DPDP Consent Gate & PII Redaction (Aadhaar, PAN, Phone, Email, Card, IFSC)"]
    B --> C["Streaming STT (faster-whisper / Whisper)"]
    B --> D["Acoustic DSP (F0, Jitter, Shimmer, Speech Rate, Pause Ratio, SNR, Tone Delta)"]
    C --> E["Multilingual Detection & Translation (EN, HI, MR, TA, TE, BN, KN, GU)"]
    D --> F["HuBERT Speech-Feature + DSP Classifier"]
    E --> G["XLM-RoBERTa Transcript-Embedding Classifier"]
    F --> H["Reliability-Weighted Stress Fusion (human_review_only, automated_fraud_decision: false)"]
    G --> H
    E --> I["Hybrid BM25 / FAISS Policy RAG & Follow-Up Question Generator"]
    H --> I
    I --> J["Kafka Event Stream & Redis Weighted Agent Triage Queue"]
    H --> J
    J --> K["React + TypeScript Agent Console & Claims Tab"]
    B --> L["SHA-256 Hash-Chained Audit Log (JSONL / Supabase)"]
    H --> L
    K --> M["Recorded Q&A Answer Notes & Per-Agent Claims Sync"]
    M --> J
```

## Key Engineering Features

### Backend Modules (`ml_backend/`)

- **`ml_backend/audio/`**
  - `features.py`: Extracts real acoustic indicators from mono PCM waveforms, including pitch (`F0`) mean and variance via normalized autocorrelation, local jitter and shimmer (voice shakiness proxies), speech rate (WPM), pause frequency and silence ratio, RMS volume variance, spectral flatness, adaptive noise floor, SNR (dB), and exponential moving-average tone-change delta against the caller's baseline. Includes a pure-Python fallback so core DSP analysis works without heavy native dependencies.
  - `stt.py`: Streaming STT wrapper targeting `faster-whisper` (int8 CPU / fp16 GPU) and OpenAI `whisper` backends, plus Levenshtein-based `WER`, corpus `WER`, and `CER` utilities.

- **`ml_backend/models/`**
  - `hubert_emotion.py`: PyTorch `HuBERT` (`facebook/hubert-base-ls960`) encoder with learnable attention pooling fused with the 12-dimensional acoustic DSP vector into a 5-class emotion classifier (`calm`, `neutral`, `anxious`, `frustrated`, `distressed`), with deterministic prosodic scoring fallback when checkpoints are absent.
  - `roberta_emotion.py`: PyTorch `XLM-RoBERTa` (`xlm-roberta-base`) masked mean-pooling transcript classifier outputting emotion probabilities, sentiment polarity (`-1` to `1`), and stress scores, with deterministic lexicon fallback.
  - `fusion.py`: Reliability-weighted late fusion combining speech emotion, transcript emotion, and call-context signals. Dynamically reduces acoustic weight when ambient noise is high (low SNR), surfaces human-readable contributing factors, and unconditionally enforces `decision_mode = "human_review_only"` and `automated_fraud_decision = false`.

- **`ml_backend/nlp/`**
  - `multilingual.py`: Zero-latency Unicode script detection across English and major Indian languages (`hi`, `mr`, `ta`, `te`, `bn`, `kn`, `gu`), HuggingFace translation pipeline wrapper (with offline insurance phrase glossary fallback), regex entity extraction (`POLICY`, `CLAIM`, `AMOUNT`, `DATE`, `VEHICLE`), intent classification, claim-type inference, urgency indicators, and missing-field tracking.

- **`ml_backend/rag/`**
  - `policy_retriever.py`: Loads policy handbooks from `ml_backend/data/policies/` (`auto`, `home`, `health`, `life`, `commercial`, `liability`) and retrieves top-k clauses using BM25 ranking with optional `sentence-transformers` + `FAISS` dense vector fusion.
  - `question_generator.py`: Generates prioritized, policy-cited follow-up questions conditioned on claim type, missing entities, emergency keywords, and caller stress level. Deduplicates previously asked questions per call and exposes `record_answer()` so agents can persist caller responses and notes directly into each call's Q&A log.

- **`ml_backend/governance/`**
  - `dpdp.py`: Implements explicit consent validation with purpose limitation and expiration/revocation (`ConsentRegistry`), Indian and general PII redaction (`redact_pii`), SHA-256 pseudonymization (`hash_identifier`), tamper-evident SHA-256 hash-chained append-only audit logging (`AuditLogger` with `verify_integrity()`), and the `enforce_human_review_guardrail()` wrapper.

- **`ml_backend/streaming/`**
  - `triage_queue.py`: Computes weighted triage priority scores from stress, sentiment, urgency keywords, claim-type risk weights, call duration, wait-time aging, and escalation intent. Publishes events to Apache Kafka topics (`cypher.calls.segments`, `cypher.triage.alerts`) and maintains a Redis sorted-set priority queue (`cypher:triage:priority`) with thread-safe in-memory fallback. Tracks latency percentiles (`p50`, `p95`, `p99`) against the `1800 ms` SLO and maintains each agent's prioritized claims list with attached Q&A answer notes.

- **`ml_backend/api/`**
  - `main.py`: FastAPI REST and WebSocket server exposing `/health`, `/api/v1/consent` (`POST`, `DELETE`), `/api/v1/analyze-chunk`, `/api/v1/analyze-audio`, `/api/v1/questions/answer`, `/api/v1/claims/agent/{agent_id}`, `/api/v1/triage/queue`, `/api/v1/policy/search`, `/api/v1/audit`, `/api/v1/privacy/erase/{caller_id}`, `/api/v1/metrics`, and `/ws/live-call/{call_id}`.

- **`ml_backend/training/`**
  - `unitlab_loader.py`: Parses UnitLab `.jsonl`, `.json`, and `.csv` call-segment exports and performs leakage-free `call_id`-grouped stratified train/val/test splits so segments from the same call never cross splits.
  - `train_hubert.py` & `train_roberta.py`: Reproducible PyTorch training scripts using class-weighted cross-entropy, AdamW, cosine LR schedule with warmup, gradient clipping, macro-F1 validation checkpointing, and held-out test metrics JSON export.
  - `evaluate.py`: Computes macro-F1, weighted-F1, accuracy, per-class precision/recall/F1, confusion matrix, corpus WER, and `p50`/`p95`/`p99` end-to-end latency against the `1.8 s` SLO.

### Frontend & Q&A / Claims Workflow (`src/`)

- **Live Call Analysis (`src/hooks/useCallSimulator.ts`, `src/lib/mlApi.ts`)**: Records explicit DPDP consent before processing, sends transcript chunks to `POST /api/v1/analyze-chunk`, and gracefully falls back to Supabase Edge Functions if `VITE_ML_API_URL` is unset or unreachable.
- **In-Browser Mic / WAV Recording (`src/lib/audioWav.ts`, `src/components/dashboard/AudioUploadPanel.tsx`)**: Captures live microphone audio, resamples and encodes 16 kHz mono 16-bit PCM WAV directly in the browser, or accepts uploaded `.wav` files for `POST /api/v1/analyze-audio`, displaying shakiness score, tone delta, and SNR.
- **Q&A Answer Recording (`src/components/dashboard/SuggestedQuestions.tsx`)**: Displays RAG-grounded questions with policy source citations and an inline note input so agents can save caller answers (`POST /api/v1/questions/answer`) and mark items asked in real time.
- **Per-Agent Claims List (`src/components/dashboard/AgentClaimsTab.tsx`, `src/pages/AgentDashboard.tsx`)**: Dedicated `Agent Claims` tab synced with `GET /api/v1/claims/agent/{agent_id}` (and local session state), displaying priority score, stress score, language, `Human Review Only` flag, claim status, summary, and expandable recorded Q&A notes.

## Target Benchmarks & Transparency

The table below distinguishes architecture design targets from what runs out of the box locally without a labeled audio corpus or GPU checkpoints.

| Metric / Component | Architecture Target (Full GPU Mode) | Local Default / Fallback Mode | How to Measure Real Scores |
| --- | --- | --- | --- |
| Speech-to-Text (`WER`) | `11.4% WER` (`faster-whisper` fine-tuned/evaluated on call audio) | `mock_passthrough` when Whisper weights are not installed | Run `evaluate.py --manifest <unitlab.jsonl>` with `faster-whisper` |
| End-to-End Latency (`p95`) | `<= 1.8 s` per call segment | Deterministic CPU path (`< 5 ms` on text smoke test) | Reported in `evaluate.py` and `GET /api/v1/metrics` |
| Emotion Classification | `0.81 macro-F1` across `4,800` UnitLab-annotated call segments | Deterministic `prosodic_fallback` + `lexicon_fallback` | Train via `train_hubert.py` and `train_roberta.py`, then evaluate |
| Policy Retrieval (RAG) | Hybrid BM25 + `sentence-transformers` / `FAISS` dense index | `BM25` keyword ranking over `ml_backend/data/policies/` | Set `CYPHER_ENABLE_DENSE_RAG=true` with `requirements-ml.txt` |
| Streaming & Queue | Live Apache Kafka + Redis sorted-set priority queue | Thread-safe in-memory queue and event store | Start services with `docker compose up -d` |

> **Transparency note:** No labeled 4,800-segment UnitLab audio dataset or trained `.pt` checkpoints are bundled in this repository. All local unit tests and `--create-sample` smoke runs verify pipeline correctness, schemas, and guardrails on synthetic data only. Real benchmark metrics must be produced by fine-tuning `train_hubert.py` and `train_roberta.py` on annotated call segments and running `evaluate.py`.

## Quick Start Guide

### (a) Run FastAPI Backend + React Frontend Locally

**Backend (lightweight CPU mode):**

```bash
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS / Linux:      source .venv/bin/activate

python -m pip install -r ml_backend/requirements.txt
uvicorn ml_backend.api.main:app --reload --port 8000
```

Verify health and OpenAPI docs at `http://localhost:8000/health` and `http://localhost:8000/docs`.

**Run unit tests and schema smoke evaluation:**

```bash
python -m unittest discover -s ml_backend/tests -v
python -m ml_backend.training.evaluate --create-sample
```

**Frontend:**

```bash
cp .env.example .env
# Set VITE_ML_API_URL=http://localhost:8000 and your Supabase URL/anon key in .env

npm install
npm run typecheck
npm run build
npm run dev
```

Open `http://localhost:5173`.

### (b) Spin Up Kafka & Redis via Docker Compose

```bash
docker compose up -d
docker compose ps
```

To run the full stack including the containerized FastAPI ML backend:

```bash
docker compose up -d --build
```

Kafka listens on `localhost:9092`, Redis on `localhost:6379`, and the ML API on `http://localhost:8000`.

### (c) Run the Supabase Migration

Apply the base schema and the governance/RAG/Q&A migration using the Supabase CLI:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

Or execute the SQL files in order inside the Supabase SQL Editor:
1. `supabase/migrations/20260416191455_create_cypher_enterprise_schema.sql`
2. `supabase/migrations/20261228000000_add_governance_rag_answers.sql`

### (d) Train on Google Colab (T4 GPU)

In a Google Colab notebook with **Runtime -> Change runtime type -> T4 GPU**:

```python
!git clone https://github.com/Saanvivee/Cypher-v1.git
%cd Cypher-v1
!pip install -q -r ml_backend/requirements-ml.txt

# Verify GPU availability
import torch
print("CUDA available:", torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU")

# Mount Drive or upload your UnitLab-exported manifest + WAV audio folder
# from google.colab import drive; drive.mount('/content/drive')
# MANIFEST = "/content/drive/MyDrive/cypher_data/unitlab_4800.jsonl"

# 1. Train HuBERT speech-feature + acoustic DSP emotion classifier
!python -m ml_backend.training.train_hubert \
  --manifest /content/unitlab_4800.jsonl \
  --output ml_backend/artifacts/hubert_emotion.pt \
  --epochs 8 --batch-size 8 --lr 2e-5

# 2. Train XLM-RoBERTa transcript emotion classifier
!python -m ml_backend.training.train_roberta \
  --manifest /content/unitlab_4800.jsonl \
  --output ml_backend/artifacts/roberta_emotion.pt \
  --epochs 6 --batch-size 16 --lr 2e-5

# 3. Evaluate macro-F1, WER, and latency against the 1.8s SLO
!python -m ml_backend.training.evaluate \
  --manifest /content/unitlab_4800.jsonl \
  --enable-hf-load \
  --output reports/eval.json
```

Copy the resulting `hubert_emotion.pt` and `roberta_emotion.pt` checkpoints into `ml_backend/artifacts/` (excluded from Git via `.gitignore`) and start the API with `CYPHER_ENABLE_HF_LOAD=true`.

## DPDP Compliance & Ethical AI

Cypher is designed with guardrails aligned to India's Digital Personal Data Protection (DPDP) Act 2023:

- **Explicit Consent Gating**: Processing endpoints return `403 Forbidden` unless valid, non-revoked consent covering the requested processing purpose (such as `claim_intake_assistance` or `acoustic_stress_triage_human_review`) is recorded via `POST /api/v1/consent`. Consent can be revoked at any time via `DELETE /api/v1/consent/{call_id}`.
- **PII Redaction & Pseudonymization**: Before storage, transcript indexing, or audit logging, `redact_pii()` masks Aadhaar, PAN, email, phone, payment card, and IFSC patterns. Caller identifiers are pseudonymized using SHA-256 hashing.
- **SHA-256 Hash-Chained Audit Logs**: Every consent decision, segment analysis, Q&A note update, and erasure action is written to an append-only JSONL ledger where each event hashes the previous event's digest. `GET /api/v1/audit` verifies full chain integrity and reports any tampered sequence number.
- **Right to Erasure**: `DELETE /api/v1/privacy/erase/{caller_id}` removes a caller's consent records, cached baselines, transcript context, Q&A notes, queue entries, and agent claim records while logging a redacted erasure completion event.
- **Human-Review-Only Guardrails**: Emotion and stress scores are assistive triage signals strictly for human agents and supervisors. Both the Python fusion layer and the PostgreSQL `CHECK` constraint enforce `decision_mode = 'human_review_only'` and `automated_fraud_decision = false`. No automated fraud determinations or adverse claim decisions are permitted.

## Repository Structure

```text
Cypher-v1/
├── docker-compose.yml              # Redis, Apache Kafka (KRaft), and FastAPI ML service
├── .env.example                    # Frontend and ML backend environment template
├── ml_backend/
│   ├── api/main.py                 # FastAPI REST & WebSocket server
│   ├── audio/                      # Acoustic DSP extractor & streaming STT / WER utils
│   ├── data/policies/              # Demo insurance policy corpus for RAG
│   ├── governance/dpdp.py          # Consent gate, PII redaction, hash-chained audit log
│   ├── models/                     # HuBERT, XLM-RoBERTa, and reliability-weighted fusion
│   ├── nlp/multilingual.py         # Language detection, translation, entity & intent NLP
│   ├── rag/                        # BM25/FAISS retriever & Q&A answer recorder
│   ├── streaming/triage_queue.py   # Kafka/Redis weighted queue & per-agent claims store
│   ├── training/                   # UnitLab loader, train_hubert, train_roberta, evaluate
│   ├── tests/test_pipeline.py      # Unit & end-to-end integration tests
│   ├── requirements.txt            # Lightweight local API & DSP dependencies
│   └── requirements-ml.txt         # Full PyTorch, Whisper, FAISS, Kafka & Redis stack
├── src/                            # React 18 + TypeScript + Tailwind frontend
│   ├── components/dashboard/       # AudioUploadPanel, AgentClaimsTab, SuggestedQuestions
│   ├── hooks/useCallSimulator.ts   # ML API wiring with Supabase Edge Function fallback
│   └── lib/                        # audioWav.ts (16kHz PCM WAV), mlApi.ts, supabase.ts
└── supabase/
    ├── functions/                  # Legacy/fallback Edge Functions
    └── migrations/                 # Enterprise schema + DPDP/RAG/Q&A migration
```
