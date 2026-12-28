import { useRef, useState } from "react";
import { Mic, Square, Upload, ShieldCheck, AudioLines, AlertCircle, Languages } from "lucide-react";
import {
  isSpeechRecognitionSupported,
  LiveSpeechTranscriber,
  MicWavRecorder,
} from "../../lib/audioWav";
import { isMLBackendConfigured, type MLSegmentResponse } from "../../lib/mlApi";
import { useApp } from "../../context/AppContext";
import { useCallSimulator } from "../../hooks/useCallSimulator";
import type { ClaimType } from "../../types";

const CLAIM_OPTIONS: ClaimType[] = ["auto", "home", "health", "life", "commercial", "liability"];
const LANG_OPTIONS = [
  { code: "en-IN", label: "English (IN)" },
  { code: "en-US", label: "English (US)" },
  { code: "hi-IN", label: "Hindi" },
  { code: "ta-IN", label: "Tamil" },
  { code: "te-IN", label: "Telugu" },
  { code: "bn-IN", label: "Bengali" },
  { code: "mr-IN", label: "Marathi" },
];

export default function AudioUploadPanel() {
  const { dispatch } = useApp();
  const { analyzeAudioFile, submitUtterance } = useCallSimulator();
  const recorderRef = useRef<MicWavRecorder | null>(null);
  const transcriberRef = useRef<LiveSpeechTranscriber | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const spokenChunksRef = useRef<string[]>([]);

  const [isRecording, setIsRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [consentGranted, setConsentGranted] = useState(true);
  const [claimType, setClaimType] = useState<ClaimType>("auto");
  const [sttLang, setSttLang] = useState("en-IN");
  const [transcriptHint, setTranscriptHint] = useState("");
  const [lastResult, setLastResult] = useState<MLSegmentResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mlConfigured = isMLBackendConfigured();
  const speechSupported = typeof window !== "undefined" && isSpeechRecognitionSupported();

  const toggleRecording = async () => {
    setError(null);
    if (!consentGranted) {
      setError("Please confirm caller DPDP consent before starting the microphone.");
      return;
    }

    if (!isRecording) {
      spokenChunksRef.current = [];
      try {
        const rec = new MicWavRecorder();
        await rec.start(level => setMicLevel(level));
        recorderRef.current = rec;
        setIsRecording(true);

        // Start real-time Web Speech API live transcription in parallel when supported.
        if (speechSupported) {
          const stt = new LiveSpeechTranscriber();
          stt.start({
            lang: sttLang,
            onInterim: text => dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: text }),
            onFinal: text => {
              spokenChunksRef.current.push(text);
              dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });
              void submitUtterance(text, "caller", claimType);
            },
            onError: msg => setError(msg),
          });
          transcriberRef.current = stt;
        }
      } catch (err) {
        setMicLevel(0);
        setError(
          err instanceof Error
            ? err.message
            : "Microphone access denied. Check browser permissions and try again."
        );
      }
      return;
    }

    setIsRecording(false);
    setMicLevel(0);
    transcriberRef.current?.stop();
    transcriberRef.current = null;
    dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });

    setBusy(true);
    try {
      const recorded = await recorderRef.current?.stop();
      recorderRef.current = null;
      if (recorded) {
        const combinedTranscript = [transcriptHint.trim(), ...spokenChunksRef.current].filter(Boolean).join(" ");
        const res = await analyzeAudioFile(recorded.file, {
          transcriptHint: combinedTranscript,
          claimType,
          consentGranted,
          rawSamples: recorded.samples,
          rawSampleRate: recorded.sampleRate,
        });
        if (res) setLastResult(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio analysis failed");
    } finally {
      setBusy(false);
    }
  };

  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    if (!consentGranted) {
      setError("Please confirm caller DPDP consent before uploading audio.");
      return;
    }
    setBusy(true);
    try {
      const res = await analyzeAudioFile(file, {
        transcriptHint: transcriptHint.trim(),
        claimType,
        consentGranted,
      });
      if (res) setLastResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to decode or analyze audio file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <AudioLines className="w-4 h-4 text-cyan-400 shrink-0" />
          <p className="text-white text-xs font-semibold truncate">Live Mic &amp; Audio</p>
        </div>
        <span
          className={`text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${
            mlConfigured
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
          }`}
        >
          {mlConfigured ? "ML API + Live Mic" : "Browser DSP + STT"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <select
          value={claimType}
          onChange={e => setClaimType(e.target.value as ClaimType)}
          className="px-2 py-1.5 rounded-lg bg-slate-950/70 border border-slate-700/70 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-500/60"
        >
          {CLAIM_OPTIONS.map(t => (
            <option key={t} value={t}>
              {t.charAt(0).toUpperCase() + t.slice(1)} claim
            </option>
          ))}
        </select>

        <div className="relative">
          <Languages className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <select
            value={sttLang}
            onChange={e => setSttLang(e.target.value)}
            className="w-full pl-6 pr-2 py-1.5 rounded-lg bg-slate-950/70 border border-slate-700/70 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-500/60"
          >
            {LANG_OPTIONS.map(l => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <input
        type="text"
        value={transcriptHint}
        onChange={e => setTranscriptHint(e.target.value)}
        placeholder="Optional transcript note for uploaded audio..."
        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-700/70 text-[11px] text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
      />

      <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={consentGranted}
          onChange={e => setConsentGranted(e.target.checked)}
          className="rounded border-slate-600 bg-slate-950 text-emerald-500"
        />
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="truncate">DPDP consent confirmed (human review only)</span>
      </label>

      {isRecording && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-red-300">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              {speechSupported ? "Listening & transcribing live..." : "Recording audio..."}
            </span>
            <span>{Math.round(micLevel * 100)}%</span>
          </div>
          <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-amber-400 transition-all duration-75"
              style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleRecording}
          disabled={busy}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${
            isRecording
              ? "bg-red-600 hover:bg-red-500 text-white"
              : "bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white"
          }`}
        >
          {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          <span>{isRecording ? "Stop & Score" : "Record Mic"}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || isRecording}
          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/70 text-slate-100 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{busy ? "Analyzing..." : "Upload Audio"}</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
          className="hidden"
          onChange={onFileSelected}
        />
      </div>

      {!speechSupported && (
        <p className="text-[10px] text-amber-300/80">
          Live speech-to-text requires Chrome/Edge. Acoustic voice scoring still works everywhere.
        </p>
      )}

      {error && (
        <div className="flex items-start gap-1.5 text-[11px] text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {lastResult?.acoustic && (
        <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-center">
          <div className="rounded-lg bg-slate-950/70 p-1.5 border border-slate-800">
            <p className="text-[10px] text-slate-500">Shakiness</p>
            <p className="text-xs font-bold text-amber-300">{lastResult.acoustic.shakiness_score}</p>
          </div>
          <div className="rounded-lg bg-slate-950/70 p-1.5 border border-slate-800">
            <p className="text-[10px] text-slate-500">Tone Δ</p>
            <p className="text-xs font-bold text-cyan-300">{lastResult.acoustic.tone_change_delta}</p>
          </div>
          <div className="rounded-lg bg-slate-950/70 p-1.5 border border-slate-800">
            <p className="text-[10px] text-slate-500">SNR</p>
            <p className="text-xs font-bold text-slate-200">{lastResult.acoustic.snr_db.toFixed(0)} dB</p>
          </div>
        </div>
      )}
    </div>
  );
}
