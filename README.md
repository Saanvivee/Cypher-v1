# Cypher

A claims workspace for live transcription, acoustic signal analysis and suggested follow-up questions. The React console connects to a FastAPI service for human-review triage.

[Live console](https://cypher-gamma-ten.vercel.app/) · [Profile](https://github.com/Saanvivee)

## Features

- Microphone recording with a consent check, WAV download and manual Caller/Agent switching.
- Multilingual transcription through Whisper when the ML API is configured. Browser speech recognition is available as a fallback in supported browsers.
- Caller voice estimates for tone change and background noise, with suggested questions and answer notes.
- Supabase authentication and a supervisor review queue.

Voice scores are heuristic estimates for human review. Speaker labels are selected manually. Remote call capture requires a telephony integration.

## Run the console

Requirements: Node.js and npm.

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to your Supabase project URL and public key. Apply the SQL migrations in `supabase/migrations` in filename order. Configure the Auth Site URL and redirect URLs for your deployment. Never put a service role key in a Vite variable.

## Run the ML service

Use Python 3.11 or 3.12 in a virtual environment.

```bash
python -m pip install -r ml_backend/requirements-stt.txt
python -m uvicorn ml_backend.api.main:app --host 127.0.0.1 --port 8000
```

Set `VITE_ML_API_URL=http://localhost:8000` in `.env.local` and restart Vite. The first Whisper startup downloads model weights. Check `/health` on the API for the active backend.

For hosted use, serve the API over HTTPS and configure `CYPHER_REQUIRE_AUTH`, `CYPHER_SUPABASE_URL`, `CYPHER_SUPABASE_ANON_KEY` and `CYPHER_CORS_ORIGINS` on the server. The service currently keeps ownership and claims in memory, so durable storage and a security review are needed for production.

## Structure

- `src/` — React and TypeScript console
- `ml_backend/` — FastAPI, speech processing, retrieval and triage
- `supabase/migrations/` — database and access policies

## Checks

```bash
npm run typecheck
npm run build
npm run lint
python -m pytest ml_backend/tests -q
```
