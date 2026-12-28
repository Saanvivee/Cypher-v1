import { useCallback, useRef, useEffect } from "react";
import { supabase, callEdgeFunction, isSupabaseConfigured } from "../lib/supabase";
import {
  analyzeCallAudio,
  analyzeCallSegment,
  isMLBackendConfigured,
  recordCallConsent,
  type MLSegmentResponse,
} from "../lib/mlApi";
import {
  decodeAudioFileToMonoPcm,
  encodeMonoPcmWav,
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
    agent_response: q.agent_response,
    policy_source: q.policy_source ?? undefined,
    created_at: new Date().toISOString(),
  }));
}

export function useCallController() {
  const { state, dispatch, notify } = useApp();
  const { agent } = useAuth();
  const stateRef = useRef(state);
  stateRef.current = state;
  const simulatorRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const durationRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scriptRef = useRef<string[][]>([]);
  const scriptIndexRef = useRef(0);
  const callIdRef = useRef<string | null>(null);
  const durationRef2 = useRef(0);
  const baselineRef = useRef<SpeakerBaseline | null>(null);
  const backendWarningRef = useRef(false);
  const lastStressRef = useRef<number | undefined>(undefined);

  const stopSimulator = useCallback(() => {
    if (simulatorRef.current) clearInterval(simulatorRef.current);
    if (durationRef.current) clearInterval(durationRef.current);
    simulatorRef.current = null;
    durationRef.current = null;
    callIdRef.current = null;
  }, []);

  useEffect(() => () => stopSimulator(), [stopSimulator]);

  const ensureActiveCall = useCallback((label = "Live Mic / Voice Caller", claimType?: ClaimType): Call => {
    const existing = stateRef.current.activeCall.call;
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
  }, [agent?.id, dispatch, notify]);

  const applyMLResponse = useCallback((
    callId: string,
    speaker: "agent" | "caller",
    rawText: string,
    res: MLSegmentResponse,
    engine: "ml_api" | "browser_dsp",
    omitTranscript = false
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

    if (speaker === "agent") {
      const text = rawText.trim() || res.transcript_text?.trim() || res.nlp.translated_text?.trim();
      if (text && !omitTranscript) dispatch({ type: "ADD_TRANSCRIPT", payload: {
        id: `t_${++transcriptIdCounter}`, call_id: callId, speaker, text,
        sentiment_score: 0, keywords: [], timestamp: new Date().toISOString(),
      } });
      return { nlp, stressRes, scoring };
    }
    if (res.acoustic) lastStressRef.current = stressRes.score;
    dispatch({ type: "SET_ANALYSIS_ENGINE", payload: engine });
    dispatch({ type: "SET_MODEL_BACKENDS", payload: res.stress.model_backends ?? null });
    dispatch({ type: "SET_NLP_RESULT", payload: nlp });
    if (res.acoustic) dispatch({ type: "SET_STRESS_RESULT", payload: stressRes });
    dispatch({ type: "SET_SCORING_RESULT", payload: scoring });
    dispatch({ type: "SET_AGENT_GUIDANCE", payload: scoring.agent_guidance });
    dispatch({
      type: "UPDATE_CALL_METRICS",
      payload: {
        ...(res.acoustic ? { stress_level: scoring.stress } : {}),
        urgency_score: scoring.urgency,
        confidence_score: scoring.confidence,
        sentiment: nlp.sentiment_label,
      },
    });

    if (res.questions?.length) {
      dispatch({ type: "MERGE_QUESTIONS", payload: mapMLQuestions(callId, res) });
    }

    const displayText = rawText.trim() || res.nlp.translated_text;
    const transcript: Transcript = {
      id: `t_${++transcriptIdCounter}`,
      call_id: callId,
      speaker,
      text: displayText,
      sentiment_score: nlp.sentiment_score,
      keywords: nlp.keywords,
      timestamp: new Date().toISOString(),
    };
    if (displayText && !omitTranscript) dispatch({ type: "ADD_TRANSCRIPT", payload: transcript });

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
    if (res.acoustic) dispatch({ type: "ADD_STRESS_METRIC", payload: stressMetric });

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
    for (const q of stateRef.current.activeCall.questions) {
      map.set(q.question, { id: q.id, is_answered: q.is_answered, answer_note: q.answer_note ?? "" });
    }
    return map;
  }, []);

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
      // The caller has explicitly authorized processing in the console.
      if (isMLBackendConfigured()) {
        try {
          await recordCallConsent({ call_id: callId, caller_id: callerId, granted: true, recorded_by: agent?.id ?? "agent_default" });
        } catch { /* The local engine remains available when the API is offline. */ }
      }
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
          if (!backendWarningRef.current) {
            backendWarningRef.current = true;
            notify("ML API unavailable. Using browser analysis for this session.", "warning");
          }
        }
      }

      // Local analysis remains available when the ML service is not configured.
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
  }, [agent?.id, applyMLResponse, buildExistingQMap, dispatch, notify]);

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
        dispatch({ type: "MERGE_QUESTIONS", payload: questions });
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
      if (callIdRef.current !== callId) return;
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
    if (callIdRef.current !== callId) return;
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
    if (speaker === "agent") {
      dispatch({ type: "ADD_TRANSCRIPT", payload: {
        id: `t_${++transcriptIdCounter}`, call_id: call.id, speaker, text: clean,
        sentiment_score: 0, keywords: [], timestamp: new Date().toISOString(),
      } });
      return null;
    }
    return processTranscriptChunk(call.id, clean, speaker, claimType ?? "auto", call.caller_phone, lastStressRef.current);
  }, [dispatch, ensureActiveCall, processTranscriptChunk]);

  const analyzeAudioFile = useCallback(async (
    file: File,
    opts: {
      transcriptHint?: string;
      languageHint?: string;
      speaker?: "agent" | "caller";
      claimType?: ClaimType;
      consentGranted: boolean;
      rawSamples?: Float32Array;
      rawSampleRate?: number;
      omitTranscript?: boolean;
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
            language: opts.languageHint ?? "und",
            recorded_by: agent?.id ?? "agent_default",
          });
          let upload: File | Blob = file;
          if (!opts.rawSamples) {
            const decoded = await decodeAudioFileToMonoPcm(file);
            upload = encodeMonoPcmWav(decoded.samples, decoded.sampleRate);
          }
          const mlRes = await analyzeCallAudio({
            audio: upload,
            call_id: call.id,
            transcript_hint: opts.transcriptHint,
            language_hint: opts.languageHint,
            speaker: opts.speaker ?? "caller",
            agent_id: agent?.id ?? "agent_default",
            caller_id: callerId,
            claim_type: opts.claimType,
            call_duration_seconds: durationRef2.current,
          });
          applyMLResponse(call.id, opts.speaker ?? "caller", opts.transcriptHint || mlRes.transcript_text || "", mlRes, "ml_api", opts.omitTranscript);
          return mlRes;
        } catch (err) {
          console.warn("ML API audio upload failed, using browser DSP:", err);
          if (!backendWarningRef.current) {
            backendWarningRef.current = true;
            notify("ML audio analysis unavailable. Using browser audio analysis.", "warning");
          }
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
      if (opts.speaker !== "agent" && !baselineRef.current) {
        baselineRef.current = {
          pitch_mean_hz: acoustic.pitch_mean_hz || 160,
          speech_rate_wpm: acoustic.speech_rate_wpm || 130,
          volume_mean_rms: acoustic.volume_mean_rms || 0.05,
        };
      } else if (opts.speaker !== "agent" && baselineRef.current) {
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
        speaker: opts.speaker ?? "caller",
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
        opts.speaker ?? "caller",
        opts.transcriptHint?.trim() || "",
        localRes,
        "browser_dsp", opts.omitTranscript
      );
      return localRes;
    } finally {
      dispatch({ type: "SET_PROCESSING", payload: false });
    }
  }, [agent?.id, applyMLResponse, buildExistingQMap, dispatch, ensureActiveCall, notify]);

  const updateLiveAudio = useCallback((samples: Float32Array, sampleRate: number, claimType: ClaimType, speaker: "agent" | "caller" = "caller") => {
    const call = stateRef.current.activeCall.call;
    if (!call) return null;
    const acoustic = extractBrowserAcousticFeatures(samples, sampleRate, undefined, baselineRef.current);
    if (speaker === "agent") return acoustic;
    // Silence and very quiet background sound do not provide a useful voice estimate.
    if (acoustic.volume_mean_rms < 0.002) return acoustic;
    if (!baselineRef.current && acoustic.pitch_mean_hz > 0) {
      baselineRef.current = {
        pitch_mean_hz: acoustic.pitch_mean_hz,
        speech_rate_wpm: acoustic.speech_rate_wpm || 130,
        volume_mean_rms: acoustic.volume_mean_rms || 0.05,
      };
    }
    const result = analyzeLocally({
      callId: call.id, text: "", speaker: "caller", agentId: agent?.id ?? "agent_default",
      callerId: call.caller_phone, claimType, callDurationSeconds: durationRef2.current,
      prevStress: lastStressRef.current, acoustic,
    });
    lastStressRef.current = result.stress.score;
    dispatch({ type: "SET_STRESS_RESULT", payload: {
      ...result.stress, decision_mode: "human_review_only", automated_fraud_decision: false,
    } });
    dispatch({ type: "UPDATE_CALL_METRICS", payload: { stress_level: result.stress.score } });
    dispatch({ type: "ADD_STRESS_METRIC", payload: {
      id: `s_${++stressIdCounter}`, call_id: call.id, score: result.stress.score,
      confidence: result.stress.confidence, pitch_variance: result.stress.pitch_variance,
      speech_rate: result.stress.speech_rate, pause_frequency: result.stress.pause_frequency,
      volume_variance: result.stress.volume_variance, timestamp: new Date().toISOString(),
    } });
    return acoustic;
  }, [agent?.id, dispatch]);

  const endCall = useCallback(async () => {
    stopSimulator();
    dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });
    dispatch({ type: "END_CALL" });
    baselineRef.current = null;
    lastStressRef.current = undefined;
    backendWarningRef.current = false;

    if (supabase && agent?.id && !agent.id.startsWith("demo-") && !agent.id.startsWith("local_")) {
      try {
        await supabase.from("agents").update({ status: "available" }).eq("id", agent.id).select();
      } catch {
        /* non-blocking */
      }
    }

    notify("Session ended.", "success");
  }, [agent, dispatch, notify, stopSimulator]);

  return { startCall, endCall, submitUtterance, analyzeAudioFile, ensureActiveCall, updateLiveAudio };
}
