# Cypher

**An insurance claims conversation workspace for agents and supervisors.**

Cypher brings microphone capture, transcription, voice-signal estimates, policy-based follow-up questions and human review into one console. It includes a React application, Supabase authentication and schema migrations, and an optional FastAPI analysis service.

[Live application](https://cypher-gamma-ten.vercel.app/) · [API setup](#run-the-analysis-service) · [Architecture](#architecture)

## Workspace interface

The authenticated workspace opens on **Overview**. Use the sidebar to access
New analysis, Claims, Audio intelligence, Analytics, Knowledge base, Review queue
and Settings. Analytics and the shared queue require supervisor or admin access.
The sidebar becomes an icon rail on tablets and a drawer on mobile. Theme
preferences are available in the header and Settings.

New analysis submits consent followed by either a PCM WAV recording or a
transcript to the configured API. The service publishes its upload limits at
`/health`. Audio transcription requires a real STT backend. The result displays
the reported model backends, available acoustic signals and any returned segment
timestamps. Reports can be downloaded as JSON and may contain sensitive data.
The API returns a single analysis response, so the interface only reports
observable request stages.

Overview and charts reflect the records returned by the service. The shared
queue is limited to 100 entries. Policyholder names and timestamps are displayed
only when available. Supervisors can assign a conversation to themselves, mark
it reviewed, or escalate it after confirmation. Review state and action history
are stored in Supabase through the authenticated API.
The current ML service keeps claim context in memory, which is lost on restart.

To enable review actions, apply
`supabase/migrations/20261228000004_review_actions.sql` after the earlier
migrations. The API must have `CYPHER_SUPABASE_URL` and
`CYPHER_SUPABASE_ANON_KEY` configured and require authentication. Actions stay
unavailable if the migration or storage connection is missing.

The bundled policy library contains example documents. Validate them against
approved policy wording before use. Self-service supervisor access is enabled
by the included migration for the requested demo workflow. Restrict role
assignment to administrators before handling real customer records.

### Interface verification

~~~bash
npm run typecheck
npm run lint
npm run build
npm test
python -m pytest ml_backend/tests -q
~~~

## What you can explore

| Workspace | Capabilities |
| --- | --- |
| Agent | Capture microphone audio with consent, choose the speaker and language, review transcripts and voice signals, and record follow-up answers. |
| Supervisor | Review the priority queue and its distribution when the analysis API is connected and the account has an authorized role. |
| Demo | Open an isolated agent or supervisor sample workspace without signing in. Switch roles, save sample notes and mark sample sessions reviewed. Demo changes are held in memory and never sent to the live services. |
| Appearance | Switch between light and dark modes from the sign-in screen or workspace. The preference is saved in the browser. |

The supervisor dashboard opens recorded call context from the review monitor. Session history also expands to show available summaries, follow-up answers and call metadata. New API records include up to 100 recent transcript turns after the configured redaction step. Older records may contain only a summary. The API currently holds this context in memory, so restarting it clears the records. Enable API authentication before exposing it publicly.

Voice signals are heuristic estimates affected by recording conditions and language. They are for human review only. They do not establish fraud, emotion or claim eligibility. The included policy handbooks are examples and must be checked against the actual policy.

## Architecture

The browser can use speech recognition where supported. An optional API provides audio transcription and analysis. When the API is unavailable, the console can use its browser analysis fallback.

~~~mermaid
flowchart TD
    U[Agent] --> UI[React console]
    UI --> AUTH[Supabase Auth]
    AUTH --> DB[(Supabase Postgres)]
    UI --> CONSENT[Recording consent]
    CONSENT --> AUDIO[Microphone or WAV]
    AUDIO --> STT[Browser speech recognition or API transcription]
    STT --> API[FastAPI analysis service]
    AUDIO --> DSP[Browser acoustic analysis]
    API --> RESULT[Signals and follow-up questions]
    DSP --> RESULT
    RESULT --> UI
    UI --> DEMO[Isolated sample workspace]
~~~

The API pipeline has optional model and infrastructure integrations. The lightweight path uses deterministic fallbacks when the corresponding models or services are not enabled.

~~~mermaid
flowchart LR
    A[Consented audio or text] --> B[STT and acoustic features]
    B --> C[Language and XLM-RoBERTa text analysis]
    B --> D[HuBERT speech and acoustic features]
    C --> F
    C --> E[Policy retrieval]
    D --> F[Multimodal fusion and priority scoring]
    E --> G[Follow-up questions]
    F --> H[Human review queue]
    G --> H
    H --> I[Agent notes and supervisor view]
~~~

## Dependencies

| Layer | Dependencies | Purpose |
| --- | --- | --- |
| Frontend | React 18, TypeScript, Vite 5 | Console, routing and development builds |
| UI | Tailwind CSS, Lucide React | Styling and icons |
| Authentication | Supabase JavaScript client, Supabase Auth and Postgres | Sessions, agent profiles and row-level security |
| API | FastAPI, Uvicorn, Pydantic, HTTPX | HTTP endpoints, validation and authentication requests |
| Audio | NumPy, browser Web Audio APIs | Acoustic features and WAV processing |
| Optional STT | faster-whisper | Audio transcription with model weights |
| Optional ML | PyTorch, Transformers, torchaudio, Sentence Transformers, FAISS | Model inference, training and dense retrieval |
| Optional streaming | Kafka, Redis, kafka-python-ng, redis | Event transport and priority queue integration |
| Verification | TypeScript compiler, ESLint, pytest | Type, style and backend checks |

Frontend packages are pinned in `package-lock.json`. Python requirements are split into lightweight, STT and full ML installations.

## HuBERT and XLM-RoBERTa

The FastAPI pipeline runs HuBERT on caller audio and XLM-RoBERTa on the transcript. HuBERT combines its speech representation with 12 acoustic features. XLM-RoBERTa classifies text after the multilingual preprocessing step. A reliability-weighted fusion combines available signals and reduces the speech weight in noisy recordings. These outputs are experimental estimates for human review and must never determine claim eligibility or fraud.

The pretrained encoders do not include Cypher's trained emotion heads. The service activates each classifier only when its matching checkpoint is present and loads successfully. Without one, it uses the deterministic prosodic or lexicon fallback. The dashboard shows service availability, checkpoint status and the backend used for the latest caller segment. HuBERT requires audio, so text-only segments do not run it.

### Train and enable the models

Install the full ML dependencies in a Python environment

~~~bash
python -m pip install -r ml_backend/requirements-ml.txt
~~~

Provide an authorized, annotated manifest in JSONL, JSON or CSV format. Each segment needs a call ID, transcript, language and one of `calm`, `neutral`, `anxious`, `frustrated` or `distressed`. HuBERT also needs a readable WAV path. See `ml_backend/training/unitlab_loader.py` for the complete schema. Split by call ID to avoid leakage between training and evaluation.

~~~bash
python -m ml_backend.training.train_hubert --manifest path/to/annotated.jsonl
python -m ml_backend.training.train_roberta --manifest path/to/annotated.jsonl
~~~

The scripts save `ml_backend/artifacts/hubert_emotion.pt` and `ml_backend/artifacts/roberta_emotion.pt` by default, alongside evaluation reports. Encoder weights and tokenizers may download on first use. Training can require substantial memory and compute. The service checks the checkpoint's encoder name and, for new checkpoints, label order. Older checkpoints from these training scripts use the same fixed label order.

Set these variables on the **API server** before starting it

~~~dotenv
CYPHER_HUBERT_CKPT=ml_backend/artifacts/hubert_emotion.pt
CYPHER_ROBERTA_CKPT=ml_backend/artifacts/roberta_emotion.pt
CYPHER_HUBERT_MODEL=facebook/hubert-base-ls960
CYPHER_ROBERTA_MODEL=xlm-roberta-base
CYPHER_MODEL_DEVICE=cpu
~~~

Use `cuda` with a compatible GPU installation or `auto` to select CUDA when available. Encoder names must match training. Restart the API after changing checkpoints and check `/health` for `model_status` and `backends`. For Docker, build with ML dependencies and mount the artifacts directory as provided in Compose

~~~bash
docker compose build --build-arg CYPHER_INSTALL_ML=true cypher-ml-api
docker compose up -d
~~~

The default Docker build installs lightweight dependencies. Keep checkpoints and datasets out of Git and restrict access to them. The hosted frontend also needs `VITE_ML_API_URL` pointing to the HTTPS API, followed by a rebuild. No trained checkpoints or hosted ML service are included in this repository.

## Run the frontend

Use a current Node.js installation with npm. From the repository root

~~~bash
npm ci
npm run dev
~~~

Open `http://localhost:5173`. The demo buttons work without a Supabase account. For real sign-in, configure Supabase as described below.

~~~bash
npm run typecheck
npm run lint
npm run build
npm run preview
~~~

## Configure authentication

1. Create a Supabase project and enable the email provider in Authentication.
2. Review the SQL in `supabase/migrations` and apply it in filename order. The base migration contains fictional demo claim inserts. Omit that seed block for a production database. Apply the role guard and the final restricted-access migration before allowing real users.
3. Set the Supabase Auth Site URL to your canonical frontend origin. Add the same origin under Redirect URLs. The current deployment uses `https://cypher-insurance.vercel.app`.
4. Copy `.env.example` to `.env.local` and set the public project URL and publishable or anon key.

~~~dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-public-key
# Optional
VITE_ML_API_URL=http://localhost:8000
~~~

Restart Vite after changing variables. Never put a service-role key in a `VITE_` variable. Vite exposes these values to the browser.

Signup lets authenticated users choose agent or supervisor access. Existing agents can enable supervisor access from the agent workspace. Apply `20261228000003_self_service_supervisor.sql` before using this feature on Supabase. The database guard permits self-service supervisor access and prevents users from assigning themselves admin access or changing profile ownership.

**Temporary access policy:** Any authenticated user can become a supervisor and access shared claims and call records. Use only with test data. Before handling real customer information, replace this policy with verified, administrator-controlled access and review the API authorization settings.

The live workspace charts caller voice estimates from captured segments. The supervisor and analytics views show priority counts from the loaded review queue. Demo charts use clearly labeled fictional sessions and remain isolated from live data. Motion respects the device's reduced-motion preference.

For Vercel, add the frontend variables under Project Settings → Environment Variables, set the build command to `npm run build` and output directory to `dist`, then redeploy. Set `VITE_ML_API_URL` to a reachable HTTPS API if using the hosted analysis service.

## Run the analysis service

Python 3.11 or 3.12 is recommended. Install the lightweight service first

~~~bash
python -m venv .venv
# macOS / Linux
source .venv/bin/activate
# Windows PowerShell instead
# .\.venv\Scripts\Activate.ps1
python -m pip install -r ml_backend/requirements.txt
python -m uvicorn ml_backend.api.main:app --host 127.0.0.1 --port 8000
~~~

Visit `http://localhost:8000/health` or `http://localhost:8000/docs`. For Whisper transcription, install `ml_backend/requirements-stt.txt` and set `CYPHER_STT_BACKEND=faster_whisper` on the API server. The first model load may download weights. For the optional model, dense retrieval and streaming dependencies, install `ml_backend/requirements-ml.txt`.

~~~bash
python -m pip install -r ml_backend/requirements-stt.txt
~~~

For a public API, configure authentication and restrict CORS on the API server

~~~dotenv
CYPHER_REQUIRE_AUTH=true
CYPHER_SUPABASE_URL=https://your-project.supabase.co
CYPHER_SUPABASE_ANON_KEY=your-public-key
CYPHER_CORS_ORIGINS=https://cypher-insurance.vercel.app
CYPHER_REQUIRE_CONSENT=true
CYPHER_REDACT_PII=true
~~~

These are server environment variables. The API validates Supabase sessions and agent roles when authentication is required. Its call ownership and claims state are currently held in memory. Use one worker for this implementation and add durable shared storage, retention controls and a security review before production use.

For local Kafka and Redis integration, the repository includes Docker Compose

~~~bash
docker compose up -d
docker compose ps
~~~

The Compose configuration is intended for local development. Review its network and authentication settings before deploying any service publicly.

## Using the console

1. Sign in or create an account. Confirm your email if confirmation is enabled. Use a demo button to explore without an account.
2. Obtain the caller's permission, select the claim type and speech language, and confirm recording consent.
3. Start the microphone and select Caller or Agent as the speaker changes. Microphone access requires browser permission and a secure origin or localhost.
4. Review the transcript and follow-up questions. Record answers and review the voice signal estimates alongside the conversation.
5. Stop recording and download the WAV if needed. Session history is cached in the current browser session.

The microphone captures the selected local input. Capturing remote telephone audio requires a separate telephony or meeting integration. Browser speech recognition support and language coverage vary by browser. The optional Whisper service can provide transcription when configured.

## API overview

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Service health and backend information |
| `POST /api/v1/consent` | Record consent for a call |
| `POST /api/v1/analyze-chunk` | Analyze a transcript segment |
| `POST /api/v1/analyze-audio` | Analyze uploaded audio |
| `POST /api/v1/questions/answer` | Record an answer and agent response |
| `GET /api/v1/claims/agent/{agent_id}` | Retrieve an agent's claims |
| `GET /api/v1/triage/queue` | Retrieve the review queue |
| `POST /api/v1/policy/search` | Search example policy clauses |

See the FastAPI OpenAPI page for request schemas and additional endpoints. Authentication and role checks depend on the server configuration.

## Repository map

~~~text
src/
  components/        Console panels, navigation and theme controls
  context/           Authentication, theme and workspace state
  hooks/             Call capture and review queue integration
  lib/               Audio processing, API client and local analysis
  pages/             Sign-in, agent, supervisor and demo screens
ml_backend/
  api/               FastAPI routes and authentication
  audio/             Speech transcription and acoustic features
  models/            Speech, text and fusion model components
  nlp/               Language detection and text processing
  rag/               Policy retrieval and question generation
  governance/        Consent, redaction and audit utilities
  streaming/         Priority queue and event integrations
  training/          Training and evaluation utilities
  tests/             Backend tests
supabase/
  migrations/        Database schema and access policies
  functions/         Supabase Edge Function implementations
~~~

## Verify changes

~~~bash
npm run typecheck
npm run lint
npm run build
python -m pytest ml_backend/tests -q
~~~

Model quality and latency depend on the dataset, hardware and enabled backends. No benchmark results or trained checkpoints are implied by the presence of training scripts. Test real email delivery, account access, microphone permissions and the hosted API in the target environment before using real claims.
