/**
 * Bridge from the React frontend to the Cypher Python ML API.
 * Set VITE_ML_API_URL=http://localhost:8000 in .env (defaults to configured env var).
 */

import { supabase } from "./supabase";

const ML_API_URL = (import.meta.env.VITE_ML_API_URL as string | undefined)?.replace(/\/+$/, "");

export function getMLApiUrl(): string | undefined {
  return ML_API_URL;
}

export function isMLBackendConfigured(): boolean {
  return Boolean(ML_API_URL);
}

export interface AgentClaimNote {
  id: string;
  question: string;
  category: string;
  is_answered: boolean;
  answer_note: string;
  agent_response?: string;
  policy_source?: string | null;
}

export interface AgentClaimRecord {
  claim_id: string;
  call_id: string;
  agent_id: string;
  caller_ref: string;
  claim_type: string;
  status: string;
  stress_score: number;
  urgency_level: "critical" | "high" | "medium" | "low";
  priority_score: number;
  flagged_for_human_review: boolean;
  language: string;
  qa_notes: AgentClaimNote[];
  summary: string;
  transcript_excerpt?: string[];
  updated_at: string;
}

export interface MLSegmentResponse {
  call_id: string;
  transcript_text?: string;
  model_predictions?: {
    speech: { label: string; confidence: number; backend: string } | null;
    text: { label: string; confidence: number; backend: string };
  };
  latency_ms: number;
  meets_latency_slo: boolean;
  stt?: {
    backend: string;
    latency_ms: number;
    language?: string;
    segments?: Array<{ start: number; end: number; text: string }>;
  };
  nlp: {
    sentiment_score: number;
    sentiment_label: "positive" | "neutral" | "negative" | "distressed";
    detected_language: string;
    translation_backend: string;
    translated_text: string;
    keywords: string[];
    entities: Array<{ text: string; type: string; value: string }>;
    intent: string;
    claim_type_hint: string;
    urgency_indicators: string[];
    missing_fields: string[];
    confidence: number;
  };
  acoustic?: {
    duration_seconds: number;
    pitch_mean_hz: number;
    pitch_variance: number;
    jitter_local: number;
    shimmer_local: number;
    speech_rate_wpm: number;
    pause_frequency: number;
    volume_variance: number;
    snr_db: number;
    shakiness_score: number;
    tone_change_delta: number;
    ambient_noise_level: string;
  } | null;
  stress: {
    score: number;
    confidence: number;
    level: "low" | "moderate" | "high" | "critical";
    emotion_label: string;
    contributing_factors: string[];
    pitch_variance: number;
    speech_rate: number;
    pause_frequency: number;
    volume_variance: number;
    shakiness_score: number;
    tone_change_delta: number;
    ambient_noise_level: string;
    snr_db: number;
    recommendation: string;
    decision_mode: "human_review_only";
    automated_fraud_decision: false;
    requires_human_review: boolean;
    model_backends?: { speech: string; text: string; fusion: string };
  };
  scoring: {
    stress: number;
    urgency: number;
    confidence: number;
    priority_score: number;
    urgency_level: "critical" | "high" | "medium" | "low";
    escalate: boolean;
    escalation_reason?: string;
    agent_guidance: string[];
    queue_position_weight: number;
  };
  questions: Array<{
    id: string;
    question: string;
    priority: number;
    category: string;
    reason: string;
    policy_source?: string | null;
    is_answered: boolean;
    answer_note: string;
    agent_response?: string;
  }>;
  policies: Array<{
    chunk_id: string;
    source: string;
    section: string;
    claim_type: string;
    text: string;
    score: number;
  }>;
  claim?: AgentClaimRecord;
}

async function mlFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!ML_API_URL) {
    throw new Error("VITE_ML_API_URL is not configured");
  }
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (session?.access_token) headers.set("Authorization", `Bearer ${session.access_token}`);
  const res = await fetch(`${ML_API_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    throw new Error(`ML API ${path} failed (${res.status}): ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

export async function recordCallConsent(payload: {
  call_id: string;
  caller_id: string;
  granted: boolean;
  language?: string;
  recorded_by?: string;
}) {
  return mlFetch("/api/v1/consent", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function analyzeCallSegment(payload: {
  call_id: string;
  text: string;
  speaker: "agent" | "caller";
  agent_id?: string;
  caller_id?: string;
  claim_type?: string;
  call_duration_seconds?: number;
  bypass_consent_for_demo?: boolean;
}): Promise<MLSegmentResponse> {
  return mlFetch<MLSegmentResponse>("/api/v1/analyze-chunk", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function analyzeCallAudio(payload: {
  audio: File | Blob;
  call_id: string;
  transcript_hint?: string;
  language_hint?: string;
  speaker?: "agent" | "caller";
  agent_id?: string;
  caller_id?: string;
  claim_type?: string;
  call_duration_seconds?: number;
  bypass_consent_for_demo?: boolean;
}): Promise<MLSegmentResponse> {
  const form = new FormData();
  form.append("audio", payload.audio, payload.audio instanceof File ? payload.audio.name : "recording.wav");
  form.append("call_id", payload.call_id);
  form.append("transcript_hint", payload.transcript_hint ?? "");
  if (payload.language_hint) form.append("language_hint", payload.language_hint);
  form.append("speaker", payload.speaker ?? "caller");
  form.append("agent_id", payload.agent_id ?? "agent_default");
  form.append("caller_id", payload.caller_id ?? "anonymous");
  if (payload.claim_type) form.append("claim_type", payload.claim_type);
  form.append("call_duration_seconds", String(payload.call_duration_seconds ?? 0));
  form.append("bypass_consent_for_demo", String(Boolean(payload.bypass_consent_for_demo)));
  return mlFetch<MLSegmentResponse>("/api/v1/analyze-audio", {
    method: "POST",
    body: form,
  });
}

export async function saveQuestionAnswer(payload: {
  call_id: string;
  question_id: string;
  answer_note: string;
  agent_response?: string;
  agent_id?: string;
}) {
  return mlFetch("/api/v1/questions/answer", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchAgentClaims(agentId: string) {
  return mlFetch<{ agent_id: string; claims: AgentClaimRecord[] }>(
    `/api/v1/claims/agent/${encodeURIComponent(agentId)}`
  );
}

export interface ReviewQueueItem {
  call_id: string;
  claim_type: string;
  urgency_level: "critical" | "high" | "medium" | "low";
  priority_score: number;
  stress?: number;
  updated_at: string;
}

export interface ReviewState {
  call_id: string;
  status: "pending" | "reviewed" | "escalated";
  assigned_to: string | null;
  updated_by: string | null;
  updated_at: string;
}
export type ReviewAction = "assign" | "review" | "escalate";

export async function fetchReviewQueue() {
  return mlFetch<{ queue: ReviewQueueItem[]; metrics?: { total_tracked_claims?: number; queue_depth?: number };
    reviews?: ReviewState[]; review_actions_available?: boolean }>("/api/v1/triage/queue?limit=100");
}

export async function applyReviewAction(callId: string, action: ReviewAction) {
  return mlFetch<ReviewState>("/api/v1/triage/calls/" + encodeURIComponent(callId) + "/review", {
    method: "POST", body: JSON.stringify({ action }),
  });
}
export async function fetchReviewCallContext(callId: string) {
  return mlFetch<{ claim: AgentClaimRecord }>(`/api/v1/triage/calls/${encodeURIComponent(callId)}`);
}
