import { useRef, useState } from "react";
import { Mic, Square, Upload, ShieldCheck, AudioLines, AlertCircle } from "lucide-react";
import { MicWavRecorder } from "../../lib/audioWav";
import { isMLBackendConfigured, type MLSegmentResponse } from "../../lib/mlApi";
import { useCallSimulator } from "../../hooks/useCallSimulator";
import type { ClaimType } from "../../types";

const CLAIM_OPTIONS: ClaimType[] = ["auto", "home", "health", "life", "commercial", "liability"];

export default function AudioUploadPanel() {
  const { analyzeAudioFile } = useCallSimulator();
  const recorderRef = useRef<MicWavRecorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consentGranted, setConsentGranted] = useState(true);
  const [claimType, setClaimType] = useState<ClaimType>("auto");
  const [transcriptHint, setTranscriptHint] = useState("");
  const [lastResult, setLastResult] = useState<MLSegmentResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAnalysis = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const res = await analyzeAudioFile(file, {
        transcriptHint: transcriptHint.trim(),
        claimType,
        consentGranted,
      });
      if (res) setLastResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Audio analysis failed");
    } finally {
      setBusy(false);
    }
  };

  const toggleRecording = async () => {
    setError(null);
    if (!isRecording) {
      try {
        const rec = new MicWavRecorder();
        await rec.start();
        recorderRef.current = rec;
        setIsRecording(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to access microphone");
      }
      return;
    }

    try {
      setIsRecording(false);
      const wavFile = await recorderRef.current?.stop();
      recorderRef.current = null;
      if (wavFile) await runAnalysis(wavFile);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recording failed");
    }
  };

  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await runAnalysis(file);
  };

  const configured = isMLBackendConfigured();

  return (
    <div className="rounded-xl bg-slate-800/60 border border-slate-700/50 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AudioLines className="w-4 h-4 text-cyan-400" />
          <p className="text-white text-xs font-semibold">Live Mic / WAV Acoustic Analysis</p>
        </div>
        <span
          className={`text-[10px] px-2 py-0.5 rounded-full border ${
            configured
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-amber-500/15 text-amber-300 border-amber-500/30"
          }`}
        >
          {configured ? "ML API Ready" : "Set VITE_ML_API_URL"}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select
          value={claimType}
          onChange={e => setClaimType(e.target.value as ClaimType)}
          className="px-2.5 py-1.5 rounded-lg bg-slate-900/70 border border-slate-700/60 text-xs text-slate-200 focus:outline-none focus:border-cyan-500/50"
        >
          {CLAIM_OPTIONS.map(t => (
            <option key={t} value={t}>
              {t.charAt(0).toUpperCase() + t.slice(1)} claim
            </option>
          ))}
        </select>

        <input
          type="text"
          value={transcriptHint}
          onChange={e => setTranscriptHint(e.target.value)}
          placeholder="Optional transcript hint..."
          className="px-2.5 py-1.5 rounded-lg bg-slate-900/70 border border-slate-700/60 text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/50"
        />
      </div>

      <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={consentGranted}
          onChange={e => setConsentGranted(e.target.checked)}
          className="rounded border-slate-600 bg-slate-900 text-emerald-500"
        />
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>Caller DPDP consent recorded (human-review triage only)</span>
      </label>

      <div className="flex items-center gap-2">
        <button
          onClick={toggleRecording}
          disabled={busy || !configured}
          className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
            isRecording
              ? "bg-red-600 hover:bg-red-500 text-white"
              : "bg-cyan-600 hover:bg-cyan-500 text-white"
          }`}
        >
          {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
          <span>{isRecording ? "Stop & Analyze" : "Record Mic"}</span>
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || isRecording || !configured}
          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{busy ? "Analyzing..." : "Upload WAV"}</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".wav,audio/wav"
          className="hidden"
          onChange={onFileSelected}
        />
      </div>

      {error && (
        <div className="flex items-start gap-1.5 text-[11px] text-red-300 bg-red-500/10 border border-red-500/25 rounded-lg p-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {lastResult?.acoustic && (
        <div className="grid grid-cols-3 gap-1.5 pt-1 text-center">
          <div className="rounded-lg bg-slate-900/70 p-2 border border-slate-700/40">
            <p className="text-[10px] text-slate-500">Shakiness</p>
            <p className="text-xs font-bold text-amber-300">{lastResult.acoustic.shakiness_score}</p>
          </div>
          <div className="rounded-lg bg-slate-900/70 p-2 border border-slate-700/40">
            <p className="text-[10px] text-slate-500">Tone Δ</p>
            <p className="text-xs font-bold text-cyan-300">{lastResult.acoustic.tone_change_delta}</p>
          </div>
          <div className="rounded-lg bg-slate-900/70 p-2 border border-slate-700/40">
            <p className="text-[10px] text-slate-500">Noise / SNR</p>
            <p className="text-xs font-bold text-slate-200">{lastResult.acoustic.snr_db.toFixed(0)} dB</p>
          </div>
        </div>
      )}
    </div>
  );
}
