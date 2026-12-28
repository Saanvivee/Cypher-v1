import { Lightbulb, AlertTriangle, TrendingUp, Activity, ShieldCheck } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { STRESS_COLOR_MAP } from "../../lib/mockData";

export default function AgentGuidance() {
  const { state } = useApp();
  const { agentGuidance, stressResult, scoringResult, nlpResult } = state.activeCall;

  const stressLevel = stressResult?.level ?? "low";
  const stressColor = STRESS_COLOR_MAP[stressLevel] ?? "#10B981";
  const shouldEscalate = scoringResult?.escalate ?? false;

  return (
    <div className="flex flex-col gap-3">
      {shouldEscalate && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-500/10 border border-red-500/40">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-red-300 text-xs font-semibold">Human Review Recommended</p>
            <p className="text-red-300/80 text-[11px] mt-0.5">{scoringResult?.escalation_reason}</p>
          </div>
        </div>
      )}

      {stressResult && (
        <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <Activity className="w-3.5 h-3.5" style={{ color: stressColor }} />
              <span className="text-white text-xs font-semibold">Acoustic Signals</span>
            </div>
            <span className="text-[10px] text-slate-500">
              {Math.round(stressResult.confidence * 100)}% conf.
            </span>
          </div>
          <div className="p-2.5 grid grid-cols-2 gap-1.5">
            {[
              { label: "Speech Rate", value: `${Math.round(stressResult.speech_rate)} wpm` },
              { label: "Pitch Var.", value: `${Math.round(stressResult.pitch_variance * 100)}%` },
              { label: "Shakiness", value: stressResult.shakiness_score !== undefined ? `${stressResult.shakiness_score}` : "Text only" },
              { label: "Tone Δ", value: stressResult.tone_change_delta !== undefined ? `${stressResult.tone_change_delta.toFixed(2)}` : "0.00" },
              { label: "Pauses", value: `${stressResult.pause_frequency.toFixed(2)} /s` },
              { label: "Ambient SNR", value: stressResult.snr_db ? `${stressResult.snr_db.toFixed(0)} dB` : (stressResult.ambient_noise_level || "n/a") },
            ].map(({ label, value }) => (
              <div key={label} className="rounded-lg bg-slate-950/70 px-2.5 py-1.5 border border-slate-800/80">
                <p className="text-slate-500 text-[10px]">{label}</p>
                <p className="text-slate-200 text-xs font-semibold mt-0.5 capitalize">{value}</p>
              </div>
            ))}
          </div>
          {stressResult.contributing_factors.length > 0 && (
            <div className="px-3 pb-2.5 space-y-1">
              {stressResult.contributing_factors.slice(0, 3).map(f => (
                <p key={f} className="text-[11px] text-slate-400 flex items-start gap-1.5">
                  <span className="text-amber-400 mt-0.5">•</span>
                  <span>{f}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 overflow-hidden">
        <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-slate-800">
          <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-white text-xs font-semibold">Agent Guidance</span>
        </div>
        <div className="p-2.5 space-y-2">
          {agentGuidance.length === 0 ? (
            <p className="text-slate-500 text-xs text-center py-4">Guidance appears as the call progresses</p>
          ) : (
            agentGuidance.map((tip, i) => (
              <div key={i} className="flex items-start gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800/80">
                <span className="w-4 h-4 rounded-full bg-cyan-500/20 flex items-center justify-center shrink-0 mt-0.5">
                  <span className="text-cyan-400 text-[10px] font-bold">{i + 1}</span>
                </span>
                <p className="text-slate-300 text-[11px] leading-relaxed">{tip}</p>
              </div>
            ))
          )}
        </div>
      </div>

      {nlpResult && (
        <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 overflow-hidden">
          <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-slate-800">
            <TrendingUp className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-white text-xs font-semibold">NLP Insights</span>
          </div>
          <div className="p-2.5 grid grid-cols-2 gap-1.5">
            <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5 border border-slate-800/80">
              <p className="text-slate-500 text-[10px]">Intent</p>
              <p className="text-slate-200 text-xs font-medium mt-0.5 capitalize truncate">
                {nlpResult.intent.replace(/_/g, " ")}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5 border border-slate-800/80">
              <p className="text-slate-500 text-[10px]">Sentiment</p>
              <p className="text-xs font-semibold mt-0.5 capitalize" style={{ color: stressColor }}>
                {nlpResult.sentiment_label}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-emerald-500/5 border border-emerald-500/20 text-[10px] text-emerald-300/90">
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>Human review only · No automated fraud decisions</span>
      </div>
    </div>
  );
}
