import { useCallback, useRef } from "react";
import { supabase, callEdgeFunction, isSupabaseConfigured } from "../lib/supabase";
import {
  analyzeCallAudio,
  analyzeCallSegment,
  isMLBackendConfigured,
  recordCallConsent,
  type AgentClaimRecord,
  type MLSegmentResponse,
} from "../lib/mlApi";
import {
  decodeAudioFileToMonoPcm,
  extractBrowserAcousticFeatures,
  type BrowserAcousticFeatures,
  type SpeakerBaseline,
} from "../lib/audioWav";
import { analyzeLocally } from "../lib/localAnalyzer";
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
  const baselineRef = useRef<SpeakerBaseline | null>(null);
  const lastStressRef = useRef<number | undefined>(undefined);

  const stopSimulator = useCallback(() => {
    if (simulatorRef.current) clearInterval(simulatorRef.current);
    if (durationRef.current) clearInterval(durationRef.current);
    simulatorRef.current = null;
    durationRef.current = null;
  }, []);

  const ensureActiveCall = useCallback((label = "Live Mic / Voice Caller", claimType?: ClaimType): Call => {
    const existing = state.activeCall.call;
    if (existing) return existing;
    const callId = `live_${Date.now()}`;
    const call: Call = {
      id: callId,
      agent_id: agent?.id ?? null,
      claim_id: null,
      caller_name: label,
      caller_phone: `caller_${callId.slice(-6)}`,
      status: "active",
      stress_level: 15,
      urgency_score: 15,
      confidence_score: 75,
      sentiment: "neutral",
      duration_seconds: 0,
      resolution_notes: "",
      started_at: new Date().toISOString(),
      ended_at: null,
      created_at: new Date().toISOString(),
    };
    callIdRef.current = callId;
    durationRef2.current = 0;
    baselineRef.current = null;
    lastStressRef.current = undefined;
    dispatch({ type: "SET_ACTIVE_CALL", payload: call });
    if (!durationRef.current) {
      durationRef.current = setInterval(() => {
        durationRef2.current += 1;
        dispatch({ type: "UPDATE_CALL_METRICS", payload: { duration_seconds: durationRef2.current } });
      }, 1000);
    }
    if (claimType) {
      notify(`Started live ${claimType.toUpperCase()} call session`, "info");
    }
    return call;
  }, [agent?.id, dispatch, notify, state.activeCall.call]);

  const applyMLResponse = useCallback((
    callId: string,
    speaker: "agent" | "caller",
    rawText: string,
    res: MLSegmentResponse,
    engine: "ml_api" | "browser_dsp"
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
      emotion_label: res.stress.emotion_label,
      contributing_factors: res.stress.contributing_factors,
      pitch_variance: res.stress.pitch_variance,
      speech_rate: res.stress.speech_rate,
      pause_frequency: res.stress.pause_frequency,
      volume_variance: res.stress.volume_variance,
      shakiness_score: res.stress.shakiness_score,
      tone_change_delta: res.stress.tone_change_delta,
      ambient_noise_level: res.stress.ambient_noise_level,
      snr_db: res.stress.snr_db,
      recommendation: res.stress.recommendation,
      decision_mode: "human_review_only",
      automated_fraud_decision: false,
      requires_human_review: res.stress.requires_human_review,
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

    lastStressRef.current = stressRes.score;
    dispatch({ type: "SET_ANALYSIS_ENGINE", payload: engine });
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

    const displayText = rawText.trim() || res.nlp.translated_text || "[Audio segment analyzed]";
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

  const buildExistingQMap = useCallback(() => {
    const map = new Map<string, { id: string; is_answered: boolean; answer_note: string }>();
    for (const q of state.activeCall.questions) {
      map.set(q.question, { id: q.id, is_answered: q.is_answered, answer_note: q.answer_note ?? "" });
    }
    return map;
  }, [state.activeCall.questions]);

  const processTranscriptChunk = useCallback(async (
    callId: string,
    text: string,
    speaker: "agent" | "caller",
    claimType: string,
    callerId: string,
    prevStress?: number,
    acoustic?: BrowserAcousticFeatures | null
  ) => {
    dispatch({ type: "SET_PROCESSING", payload: true });

    try {
      // 1. Primary: Python ML API (/api/v1/analyze-chunk).
      if (isMLBackendConfigured() && !acoustic) {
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
          return applyMLResponse(callId, speaker, text, mlRes, "ml_api");
        } catch (err) {
          console.warn("ML API unreachable, falling back:", err);
        }
      }

      // 2. Secondary: Supabase Edge Functions (only if no local acoustic DSP waveform & configured).
      if (isSupabaseConfigured && !acoustic && !isMLBackendConfigured()) {
        try {
          const nlp = await callEdgeFunction<NLPResult>("nlp-service", { call_id: callId, text, speaker });
          const stressRes = await callEdgeFunction<StressResult>("stress-detection", {
            call_id: callId,
            transcript_text: text,
            sentiment_score: nlp.sentiment_score,
            urgency_indicators: nlp.urgency_indicators,
            call_duration_seconds: durationRef2.current,
            previous_stress_score: prevStress,
          });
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
          lastStressRef.current = stressRes.score;
          dispatch({ type: "SET_ANALYSIS_ENGINE", payload: "supabase_edge" });
          dispatch({ type: "SET_NLP_RESULT", payload: nlp });
          dispatch({ type: "SET_STRESS_RESULT", payload: { ...stressRes, decision_mode: "human_review_only", automated_fraud_decision: false } });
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
          const claim: AgentClaimRecord = {
            claim_id: `CLM-${callId.slice(-5).toUpperCase()}`,
            call_id: callId,
            agent_id: agent?.id ?? "agent_default",
            caller_ref: `ref_${callerId.slice(-6)}`,
            claim_type: claimType,
            status: scoring.escalate ? "escalated" : scoring.stress >= 65 ? "under_review" : "open",
            stress_score: scoring.stress,
            urgency_level: scoring.urgency_level,
            priority_score: scoring.priority_score,
            flagged_for_human_review: scoring.stress >= 65 || scoring.escalate,
            language: "en",
            qa_notes: [],
            summary: text.slice(0, 160),
            updated_at: new Date().toISOString(),
          };
          dispatch({ type: "UPSERT_AGENT_CLAIM", payload: claim });
          return { nlp, stressRes, scoring };
        } catch (err) {
          console.warn("Supabase Edge Functions unreachable, using deterministic browser DSP engine:", err);
        }
      }

      // 3. Guaranteed fallback: deterministic in-browser acoustic DSP + multimodal stress fusion + Policy RAG.
      const localRes = analyzeLocally({
        callId,
        text,
        speaker,
        agentId: agent?.id ?? "agent_default",
        callerId,
        claimType,
        callDurationSeconds: durationRef2.current,
        prevStress: prevStress ?? lastStressRef.current,
        acoustic,
        existingQuestionIds: buildExistingQMap(),
      });
      return applyMLResponse(callId, speaker, text, localRes, "browser_dsp");
    } finally {
      dispatch({ type: "SET_PROCESSING", payload: false });
    }
  }, [agent?.id, applyMLResponse, buildExistingQMap, dispatch]);

  const loadQuestions = useCallback(async (
    callId: string,
    claimType: string,
    nlp: NLPResult,
    stressLevel: StressResult["level"]
  ) => {
    if (isMLBackendConfigured() || !isSupabaseConfigured) return;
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
      if (res.questions?.length) {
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
      }
    } catch {
      /* browser_dsp already generated RAG questions */
    }
  }, [dispatch]);

  const startCall = useCallback(async () => {
    stopSimulator();
    const callerName = CALLER_NAMES[Math.floor(Math.random() * CALLER_NAMES.length)];
    const callerPhone = CALLER_PHONES[Math.floor(Math.random() * CALLER_PHONES.length)];
    const claimType = CLAIM_TYPES[Math.floor(Math.random() * CLAIM_TYPES.length)] as ClaimType;
    const script = getRandomScript(claimType);
    const callId = `demo_${Date.now()}`;

    scriptRef.current = script;
    scriptIndexRef.current = 0;
    callIdRef.current = callId;
    durationRef2.current = 0;
    baselineRef.current = null;
    lastStressRef.current = undefined;

    const call: Call = {
      id: callId,
      agent_id: agent?.id ?? null,
      claim_id: null,
      caller_name: callerName,
      caller_phone: callerPhone,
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
      } catch {
        /* fallback handles locally */
      }
    }

    if (supabase && agent?.status !== "on_call" && agent?.id && !agent.id.startsWith("demo-") && !agent.id.startsWith("local_")) {
      try {
        await supabase.from("agents").update({ status: "on_call" }).eq("id", agent.id).select();
      } catch {
        /* non-blocking */
      }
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
    simulatorRef.current = setInterval(processNext, 4200);

    notify(`Incoming call from ${callerName} · ${claimType.toUpperCase()} claim`, "info");
  }, [agent, dispatch, notify, processTranscriptChunk, loadQuestions, stopSimulator]);

  const submitUtterance = useCallback(async (
    text: string,
    speaker: "agent" | "caller" = "caller",
    claimType?: ClaimType
  ) => {
    const clean = text.trim();
    if (!clean) return null;
    const call = ensureActiveCall("Live Voice / Transcript Session", claimType);
    return processTranscriptChunk(call.id, clean, speaker, claimType ?? "auto", call.caller_phone, lastStressRef.current);
  }, [ensureActiveCall, processTranscriptChunk]);

  const analyzeAudioFile = useCallback(async (
    file: File,
    opts: {
      transcriptHint?: string;
      claimType?: ClaimType;
      consentGranted: boolean;
      rawSamples?: Float32Array;
      rawSampleRate?: number;
    }
  ): Promise<MLSegmentResponse | null> => {
    if (!opts.consentGranted) {
      throw new Error("DPDP consent must be checked before analyzing caller audio.");
    }
    const call = ensureActiveCall("Live Mic / WAV Caller", opts.claimType);
    const callerId = call.caller_phone;
    dispatch({ type: "SET_PROCESSING", payload: true });

    try {
      // Primary: upload real 16 kHz PCM WAV to Python ML backend if configured.
      if (isMLBackendConfigured()) {
        try {
          await recordCallConsent({
            call_id: call.id,
            caller_id: callerId,
            granted: true,
            language: "en",
            recorded_by: agent?.id ?? "agent_default",
          });
          const mlRes = await analyzeCallAudio({
            audio: file,
            call_id: call.id,
            transcript_hint: opts.transcriptHint,
            speaker: "caller",
            agent_id: agent?.id ?? "agent_default",
            caller_id: callerId,
            claim_type: opts.claimType,
            call_duration_seconds: durationRef2.current,
          });
          applyMLResponse(call.id, "caller", opts.transcriptHint || mlRes.nlp.translated_text, mlRes, "ml_api");
          notify(`Audio analyzed via ML API in ${mlRes.latency_ms.toFixed(0)} ms`, "success");
          return mlRes;
        } catch (err) {
          console.warn("ML API audio upload failed, using browser DSP:", err);
        }
      }

      // Guaranteed in-browser real acoustic DSP extraction (no backend required!).
      let samples = opts.rawSamples;
      let sampleRate = opts.rawSampleRate;
      if (!samples || !sampleRate) {
        const decoded = await decodeAudioFileToMonoPcm(file);
        samples = decoded.samples;
        sampleRate = decoded.sampleRate;
      }
      const words = opts.transcriptHint?.trim() ? opts.transcriptHint.trim().split(/\s+/).length : undefined;
      const acoustic = extractBrowserAcousticFeatures(samples, sampleRate, words, baselineRef.current);

      // Update rolling caller baseline for real tone-change detection on subsequent clips.
      if (!baselineRef.current) {
        baselineRef.current = {
          pitch_mean_hz: acoustic.pitch_mean_hz || 160,
          speech_rate_wpm: acoustic.speech_rate_wpm || 130,
          volume_mean_rms: acoustic.volume_mean_rms || 0.05,
        };
      } else {
        const a = 0.25;
        baselineRef.current = {
          pitch_mean_hz: (1 - a) * baselineRef.current.pitch_mean_hz + a * (acoustic.pitch_mean_hz || baselineRef.current.pitch_mean_hz),
          speech_rate_wpm: (1 - a) * baselineRef.current.speech_rate_wpm + a * (acoustic.speech_rate_wpm || baselineRef.current.speech_rate_wpm),
          volume_mean_rms: (1 - a) * baselineRef.current.volume_mean_rms + a * (acoustic.volume_mean_rms || baselineRef.current.volume_mean_rms),
        };
      }

      const localRes = analyzeLocally({
        callId: call.id,
        text: opts.transcriptHint?.trim() || "",
        speaker: "caller",
        agentId: agent?.id ?? "agent_default",
        callerId,
        claimType: opts.claimType,
        callDurationSeconds: durationRef2.current,
        prevStress: lastStressRef.current,
        acoustic,
        existingQuestionIds: buildExistingQMap(),
      });
      applyMLResponse(
        call.id,
        "caller",
        opts.transcriptHint?.trim() || `[Voice clip · ${acoustic.duration_seconds}s · shakiness ${acoustic.shakiness_score} · SNR ${acoustic.snr_db} dB]`,
        localRes,
        "browser_dsp"
      );
      notify(`Audio analyzed in-browser (shakiness ${acoustic.shakiness_score}, SNR ${acoustic.snr_db} dB)`, "success");
      return localRes;
    } finally {
      dispatch({ type: "SET_PROCESSING", payload: false });
    }
  }, [agent?.id, applyMLResponse, buildExistingQMap, dispatch, ensureActiveCall, notify]);

  const endCall = useCallback(async () => {
    stopSimulator();
    dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });
    dispatch({ type: "END_CALL" });
    baselineRef.current = null;
    lastStressRef.current = undefined;

    if (supabase && agent?.id && !agent.id.startsWith("demo-") && !agent.id.startsWith("local_")) {
      try {
        await supabase.from("agents").update({ status: "available" }).eq("id", agent.id).select();
      } catch {
        /* non-blocking */
      }
    }

    notify("Call ended. Summary saved to Agent Claims.", "success");
  }, [agent, dispatch, notify, stopSimulator]);

  return { startCall, endCall, submitUtterance, analyzeAudioFile, ensureActiveCall };
}
