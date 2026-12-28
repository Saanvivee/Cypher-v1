import { useCallback, useRef } from "react";
import { supabase, callEdgeFunction } from "../lib/supabase";
import {
  analyzeCallAudio,
  analyzeCallSegment,
  isMLBackendConfigured,
  recordCallConsent,
  type AgentClaimRecord,
  type MLSegmentResponse,
} from "../lib/mlApi";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import type {
  Call, Transcript, StressMetric, SuggestedQuestion,
  NLPResult, StressResult, ScoringResult, ClaimType,
} from "../types";
import {
  CALLER_NAMES, CALLER_PHONES, CLAIM_TYPES, getRandomScript,
} from "../lib/mockData";

let transcriptIdCounter = 0;
let stressIdCounter = 0;
let questionIdCounter = 0;

function mapMLQuestions(callId: string, res: MLSegmentResponse): SuggestedQuestion[] {
  return res.questions.map(q => ({
    id: q.id,
    call_id: callId,
    question: q.question,
    priority: q.priority,
    category: q.category as SuggestedQuestion["category"],
    reason: q.reason,
    is_answered: q.is_answered,
    answer_note: q.answer_note,
    policy_source: q.policy_source ?? undefined,
    created_at: new Date().toISOString(),
  }));
}

export function useCallSimulator() {
  const { state, dispatch, notify } = useApp();
  const { agent } = useAuth();
  const simulatorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const durationRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scriptRef = useRef<string[][]>([]);
  const scriptIndexRef = useRef(0);
  const callIdRef = useRef<string | null>(null);
  const durationRef2 = useRef(0);

  const stopSimulator = useCallback(() => {
    if (simulatorRef.current) clearInterval(simulatorRef.current);
    if (durationRef.current) clearInterval(durationRef.current);
    simulatorRef.current = null;
    durationRef.current = null;
  }, []);

  const applyMLResponse = useCallback((
    callId: string,
    speaker: "agent" | "caller",
    rawText: string,
    res: MLSegmentResponse
  ) => {
    const nlp: NLPResult = {
      sentiment_score: res.nlp.sentiment_score,
      sentiment_label: res.nlp.sentiment_label,
      keywords: res.nlp.keywords,
      entities: res.nlp.entities,
      intent: res.nlp.intent,
      urgency_indicators: res.nlp.urgency_indicators,
      confidence: res.nlp.confidence,
    };
    const stressRes: StressResult = {
      score: res.stress.score,
      confidence: res.stress.confidence,
      level: res.stress.level,
      contributing_factors: res.stress.contributing_factors,
      pitch_variance: res.stress.pitch_variance,
      speech_rate: res.stress.speech_rate,
      pause_frequency: res.stress.pause_frequency,
      volume_variance: res.stress.volume_variance,
      recommendation: res.stress.recommendation,
    };
    const scoring: ScoringResult = {
      stress: res.scoring.stress,
      urgency: res.scoring.urgency,
      confidence: res.scoring.confidence,
      priority_score: res.scoring.priority_score,
      urgency_level: res.scoring.urgency_level,
      escalate: res.scoring.escalate,
      escalation_reason: res.scoring.escalation_reason,
      agent_guidance: res.scoring.agent_guidance,
      queue_position_weight: res.scoring.queue_position_weight,
    };

    dispatch({ type: "SET_NLP_RESULT", payload: nlp });
    dispatch({ type: "SET_STRESS_RESULT", payload: stressRes });
    dispatch({ type: "SET_SCORING_RESULT", payload: scoring });
    dispatch({ type: "SET_AGENT_GUIDANCE", payload: scoring.agent_guidance });
    dispatch({
      type: "UPDATE_CALL_METRICS",
      payload: {
        stress_level: scoring.stress,
        urgency_score: scoring.urgency,
        confidence_score: scoring.confidence,
        sentiment: nlp.sentiment_label,
      },
    });

    if (res.questions?.length) {
      dispatch({ type: "SET_QUESTIONS", payload: mapMLQuestions(callId, res) });
    }

    const displayText = rawText || res.nlp.translated_text || "[Audio segment analyzed]";
    const transcript: Transcript = {
      id: `t_${++transcriptIdCounter}`,
      call_id: callId,
      speaker,
      text: displayText,
      sentiment_score: nlp.sentiment_score,
      keywords: nlp.keywords,
      timestamp: new Date().toISOString(),
    };
    dispatch({ type: "ADD_TRANSCRIPT", payload: transcript });

    const stressMetric: StressMetric = {
      id: `s_${++stressIdCounter}`,
      call_id: callId,
      score: stressRes.score,
      confidence: stressRes.confidence,
      pitch_variance: stressRes.pitch_variance,
      speech_rate: stressRes.speech_rate,
      pause_frequency: stressRes.pause_frequency,
      volume_variance: stressRes.volume_variance,
      timestamp: new Date().toISOString(),
    };
    dispatch({ type: "ADD_STRESS_METRIC", payload: stressMetric });

    if (res.claim) {
      dispatch({ type: "UPSERT_AGENT_CLAIM", payload: res.claim });
    }

    if (scoring.urgency_level === "critical" || scoring.escalate) {
      notify("High stress flagged for human review — consider supervisor escalation", "warning");
    }

    return { nlp, stressRes, scoring };
  }, [dispatch, notify]);

  const upsertLocalFallbackClaim = useCallback((
    callId: string,
    claimType: string,
    text: string,
    scoring: ScoringResult,
    sentiment: string
  ) => {
    const claim: AgentClaimRecord = {
      claim_id: `CLM-${callId.slice(-5)}`,
      call_id: callId,
      agent_id: agent?.id ?? "agent_default",
      caller_ref: `local_${callId.slice(-6)}`,
      claim_type: claimType,
      status: scoring.escalate ? "escalated" : scoring.stress >= 65 ? "under_review" : "open",
      stress_score: scoring.stress,
      urgency_level: scoring.urgency_level,
      priority_score: scoring.priority_score,
      flagged_for_human_review: scoring.stress >= 65 || scoring.escalate,
      language: "en",
      qa_notes: [],
      summary: `${sentiment.toUpperCase()}: ${text.slice(0, 160)}`,
      updated_at: new Date().toISOString(),
    };
    dispatch({ type: "UPSERT_AGENT_CLAIM", payload: claim });
  }, [agent?.id, dispatch]);

  const processTranscriptChunk = useCallback(async (
    callId: string,
    text: string,
    speaker: "agent" | "caller",
    claimType: string,
    callerId: string,
    prevStress?: number
  ) => {
    dispatch({ type: "SET_PROCESSING", payload: true });

    try {
      // Primary path: real Cypher Python ML backend (/api/v1/analyze-chunk).
      if (isMLBackendConfigured()) {
        try {
          const mlRes = await analyzeCallSegment({
            call_id: callId,
            text,
            speaker,
            agent_id: agent?.id ?? "agent_default",
            caller_id: callerId,
            claim_type: claimType,
            call_duration_seconds: durationRef2.current,
          });
          return applyMLResponse(callId, speaker, text, mlRes);
        } catch (err) {
          console.warn("ML API unavailable, falling back to Supabase edge functions:", err);
        }
      }

      // Secondary fallback: existing Supabase Edge Functions.
      const nlp = await callEdgeFunction<NLPResult>("nlp-service", {
        call_id: callId,
        text,
        speaker,
      });
      dispatch({ type: "SET_NLP_RESULT", payload: nlp });

      const stressRes = await callEdgeFunction<StressResult>("stress-detection", {
        call_id: callId,
        transcript_text: text,
        sentiment_score: nlp.sentiment_score,
        urgency_indicators: nlp.urgency_indicators,
        call_duration_seconds: durationRef2.current,
        previous_stress_score: prevStress,
      });
      dispatch({ type: "SET_STRESS_RESULT", payload: stressRes });

      const scoring = await callEdgeFunction<ScoringResult>("scoring-engine", {
        call_id: callId,
        stress_score: stressRes.score,
        stress_confidence: stressRes.confidence,
        sentiment_score: nlp.sentiment_score,
        urgency_indicators: nlp.urgency_indicators,
        call_duration_seconds: durationRef2.current,
        keywords: nlp.keywords,
        intent: nlp.intent,
      });
      dispatch({ type: "SET_SCORING_RESULT", payload: scoring });
      dispatch({ type: "SET_AGENT_GUIDANCE", payload: scoring.agent_guidance });

      dispatch({
        type: "UPDATE_CALL_METRICS",
        payload: {
          stress_level: scoring.stress,
          urgency_score: scoring.urgency,
          confidence_score: scoring.confidence,
          sentiment: nlp.sentiment_label,
        },
      });

      dispatch({
        type: "ADD_TRANSCRIPT",
        payload: {
          id: `t_${++transcriptIdCounter}`,
          call_id: callId,
          speaker,
          text,
          sentiment_score: nlp.sentiment_score,
          keywords: nlp.keywords,
          timestamp: new Date().toISOString(),
        },
      });

      dispatch({
        type: "ADD_STRESS_METRIC",
        payload: {
          id: `s_${++stressIdCounter}`,
          call_id: callId,
          score: stressRes.score,
          confidence: stressRes.confidence,
          pitch_variance: stressRes.pitch_variance,
          speech_rate: stressRes.speech_rate,
          pause_frequency: stressRes.pause_frequency,
          volume_variance: stressRes.volume_variance,
          timestamp: new Date().toISOString(),
        },
      });

      upsertLocalFallbackClaim(callId, claimType, text, scoring, nlp.sentiment_label);

      if (scoring.urgency_level === "critical" || scoring.escalate) {
        notify("High stress detected — consider supervisor escalation", "warning");
      }

      return { nlp, stressRes, scoring };
    } catch {
      return null;
    } finally {
      dispatch({ type: "SET_PROCESSING", payload: false });
    }
  }, [agent?.id, applyMLResponse, dispatch, notify, upsertLocalFallbackClaim]);

  const loadQuestions = useCallback(async (
    callId: string,
    claimType: string,
    nlp: NLPResult,
    stressLevel: StressResult["level"]
  ) => {
    // When ML backend is active, questions are already returned by /api/v1/analyze-chunk.
    if (isMLBackendConfigured()) return;
    try {
      const res = await callEdgeFunction<{ questions: Array<{ question: string; priority: number; category: string; reason: string }> }>(
        "question-generator",
        {
          call_id: callId,
          claim_type: claimType,
          intent: nlp.intent,
          keywords: nlp.keywords,
          urgency_indicators: nlp.urgency_indicators,
          stress_level: stressLevel,
          transcript_summary: "",
        }
      );
      const questions: SuggestedQuestion[] = res.questions.map(q => ({
        id: `q_${++questionIdCounter}`,
        call_id: callId,
        question: q.question,
        priority: q.priority,
        category: q.category as SuggestedQuestion["category"],
        reason: q.reason,
        is_answered: false,
        created_at: new Date().toISOString(),
      }));
      dispatch({ type: "SET_QUESTIONS", payload: questions });
    } catch {
      /* silent */
    }
  }, [dispatch]);

  const startCall = useCallback(async () => {
    const callerName = CALLER_NAMES[Math.floor(Math.random() * CALLER_NAMES.length)];
    const callerPhone = CALLER_PHONES[Math.floor(Math.random() * CALLER_PHONES.length)];
    const claimType = CLAIM_TYPES[Math.floor(Math.random() * CLAIM_TYPES.length)] as ClaimType;
    const script = getRandomScript(claimType);
    const callId = `demo_${Date.now()}`;

    scriptRef.current = script;
    scriptIndexRef.current = 0;
    callIdRef.current = callId;
    durationRef2.current = 0;

    const call: Call = {
      id: callId,
      agent_id: agent?.id ?? null,
      claim_id: null,
      caller_name: callerName,
      caller_phone: callerPhone,
      status: "active",
      stress_level: 25,
      urgency_score: 20,
      confidence_score: 80,
      sentiment: "neutral",
      duration_seconds: 0,
      resolution_notes: "",
      started_at: new Date().toISOString(),
      ended_at: null,
      created_at: new Date().toISOString(),
    };

    dispatch({ type: "SET_ACTIVE_CALL", payload: call });

    if (isMLBackendConfigured()) {
      try {
        await recordCallConsent({
          call_id: callId,
          caller_id: callerPhone,
          granted: true,
          language: "en",
          recorded_by: agent?.id ?? "agent_default",
        });
      } catch (err) {
        console.warn("Unable to record consent on ML API:", err);
      }
    }

    if (agent?.status !== "on_call" && agent?.id) {
      await supabase.from("agents").update({ status: "on_call" }).eq("id", agent.id).select();
    }

    durationRef.current = setInterval(() => {
      durationRef2.current += 1;
      dispatch({ type: "UPDATE_CALL_METRICS", payload: { duration_seconds: durationRef2.current } });
    }, 1000);

    let prevStress: number | undefined;

    const processNext = async () => {
      if (scriptIndexRef.current >= script.length) {
        stopSimulator();
        return;
      }
      const [speaker, text] = script[scriptIndexRef.current] as [string, string];
      scriptIndexRef.current += 1;

      const result = await processTranscriptChunk(
        callId,
        text,
        speaker as "agent" | "caller",
        claimType,
        callerPhone,
        prevStress
      );

      if (result) {
        prevStress = result.stressRes.score;
        if (scriptIndexRef.current === 2) {
          await loadQuestions(callId, claimType, result.nlp, result.stressRes.level);
        }
      }
    };

    await processNext();
    simulatorRef.current = setInterval(processNext, 4500);

    notify(`Incoming call from ${callerName} — ${claimType.toUpperCase()} claim`, "info");
  }, [agent, dispatch, notify, processTranscriptChunk, loadQuestions, stopSimulator]);

  const analyzeAudioFile = useCallback(async (
    file: File,
    opts: { transcriptHint?: string; claimType?: ClaimType; consentGranted: boolean }
  ): Promise<MLSegmentResponse | null> => {
    if (!isMLBackendConfigured()) {
      throw new Error("Configure VITE_ML_API_URL to run live mic/WAV analysis.");
    }

    const activeCall = state.activeCall.call;
    const callId = activeCall?.id ?? `audio_${Date.now()}`;
    const callerId = activeCall?.caller_phone ?? `mic_${callId.slice(-6)}`;

    if (!activeCall) {
      dispatch({
        type: "SET_ACTIVE_CALL",
        payload: {
          id: callId,
          agent_id: agent?.id ?? null,
          claim_id: null,
          caller_name: "Live Mic / WAV Caller",
          caller_phone: callerId,
          status: "active",
          stress_level: 20,
          urgency_score: 20,
          confidence_score: 80,
          sentiment: "neutral",
          duration_seconds: 0,
          resolution_notes: "",
          started_at: new Date().toISOString(),
          ended_at: null,
          created_at: new Date().toISOString(),
        },
      });
    }

    await recordCallConsent({
      call_id: callId,
      caller_id: callerId,
      granted: opts.consentGranted,
      language: "en",
      recorded_by: agent?.id ?? "agent_default",
    });

    dispatch({ type: "SET_PROCESSING", payload: true });
    try {
      const mlRes = await analyzeCallAudio({
        audio: file,
        call_id: callId,
        transcript_hint: opts.transcriptHint,
        speaker: "caller",
        agent_id: agent?.id ?? "agent_default",
        caller_id: callerId,
        claim_type: opts.claimType,
        call_duration_seconds: durationRef2.current,
      });
      applyMLResponse(callId, "caller", opts.transcriptHint || mlRes.nlp.translated_text, mlRes);
      notify(`Audio analyzed in ${mlRes.latency_ms.toFixed(0)} ms (human review only)`, "success");
      return mlRes;
    } finally {
      dispatch({ type: "SET_PROCESSING", payload: false });
    }
  }, [agent?.id, applyMLResponse, dispatch, notify, state.activeCall.call]);

  const endCall = useCallback(async () => {
    stopSimulator();
    dispatch({ type: "END_CALL" });

    if (agent?.id) {
      await supabase.from("agents").update({ status: "available" }).eq("id", agent.id).select();
    }

    notify("Call ended. Summary saved to Agent Claims.", "success");
  }, [agent, dispatch, notify, stopSimulator]);

  return { startCall, endCall, analyzeAudioFile };
}
