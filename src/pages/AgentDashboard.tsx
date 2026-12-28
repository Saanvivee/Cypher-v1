import { useState } from "react";
import { Phone, TrendingUp, CheckCircle, ClipboardList, Radio, ShieldCheck } from "lucide-react";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { isMLBackendConfigured } from "../lib/mlApi";
import AppLayout from "../components/layout/AppLayout";
import CallControls from "../components/dashboard/CallControls";
import StressGauge from "../components/dashboard/StressGauge";
import LiveTranscript from "../components/dashboard/LiveTranscript";
import SuggestedQuestions from "../components/dashboard/SuggestedQuestions";
import AgentGuidance from "../components/dashboard/AgentGuidance";
import AudioUploadPanel from "../components/dashboard/AudioUploadPanel";
import AgentClaimsTab from "../components/dashboard/AgentClaimsTab";
import { MetricCard, MetricGrid } from "../components/dashboard/MetricCards";
import { formatDuration } from "../lib/mockData";

export default function AgentDashboard() {
  const { state } = useApp();
  const { agent } = useAuth();
  const { activeCall, agentClaims } = state;
  const call = activeCall.call;
  const [activeTab, setActiveTab] = useState<"console" | "claims">("console");

  const mlConfigured = isMLBackendConfigured();
  const avgStress = agentClaims.length
    ? Math.round(agentClaims.reduce((s, c) => s + c.stress_score, 0) / agentClaims.length)
    : agent?.avg_stress_score ?? 0;

  return (
    <AppLayout>
      <div className="flex flex-col h-full">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 shrink-0 gap-4 flex-wrap bg-slate-950/60">
          <div className="flex items-center gap-4 flex-wrap">
            <div>
              <h1 className="text-white font-bold text-base leading-tight">Agent Console</h1>
              <p className="text-slate-500 text-xs mt-0.5">
                {agent?.name} · {agent?.department}
              </p>
            </div>

            <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5">
              <button
                onClick={() => setActiveTab("console")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === "console"
                    ? "bg-gradient-to-r from-cyan-600 to-blue-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                Live Console
              </button>
              <button
                onClick={() => setActiveTab("claims")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === "claims"
                    ? "bg-gradient-to-r from-cyan-600 to-blue-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                Agent Claims
                {agentClaims.length > 0 && (
                  <span className="ml-0.5 px-1.5 rounded-full bg-slate-950/60 text-[10px]">
                    {agentClaims.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          <CallControls />
        </div>

        <div className="flex-1 overflow-hidden">
          {activeTab === "claims" ? (
            <AgentClaimsTab />
          ) : !call ? (
            <div className="flex flex-col h-full overflow-y-auto p-5 gap-5">
              <MetricGrid cols={4}>
                <MetricCard
                  label="Session Claims"
                  value={agentClaims.length}
                  sub="Recorded in this workspace"
                  icon={<ClipboardList className="w-4 h-4" />}
                  color="info"
                />
                <MetricCard
                  label="Avg Stress Score"
                  value={`${avgStress}%`}
                  sub={avgStress >= 65 ? "Elevated" : "Within baseline"}
                  icon={<TrendingUp className="w-4 h-4" />}
                  color={avgStress >= 65 ? "warning" : "success"}
                />
                <MetricCard
                  label="Analysis Engine"
                  value={mlConfigured ? "ML API" : "Browser DSP"}
                  sub={mlConfigured ? "FastAPI connected" : "In-browser real DSP + STT"}
                  icon={<CheckCircle className="w-4 h-4" />}
                  color="success"
                />
                <MetricCard
                  label="Governance"
                  value="DPDP Ready"
                  sub="Human review only"
                  icon={<ShieldCheck className="w-4 h-4" />}
                  color="info"
                />
              </MetricGrid>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 min-h-[420px]">
                <div className="lg:col-span-4 flex flex-col gap-4">
                  <AudioUploadPanel />
                  <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4 space-y-2">
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4 text-emerald-400" />
                      <p className="text-white text-xs font-semibold">Quick ways to test</p>
                    </div>
                    <ul className="text-xs text-slate-400 space-y-1.5 list-disc pl-4">
                      <li>Click <strong className="text-slate-200">Simulate Incoming Call</strong> to watch live transcript, stress scoring, and RAG prompts.</li>
                      <li>Click <strong className="text-slate-200">Record Mic</strong> to speak live and get real-time transcription plus shakiness, tone delta, and SNR.</li>
                      <li>Click <strong className="text-slate-200">Upload Audio</strong> to score any WAV/MP3/M4A clip.</li>
                      <li>Or type a caller message directly in the transcript box on the right.</li>
                    </ul>
                  </div>
                </div>

                <div className="lg:col-span-8 rounded-2xl border border-slate-800 overflow-hidden min-h-[380px]">
                  <LiveTranscript />
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col lg:flex-row h-full overflow-y-auto lg:overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
              <div className="w-full lg:w-72 xl:w-80 shrink-0 flex flex-col gap-3 p-3.5 lg:overflow-y-auto scrollbar-thin bg-slate-950/40">
                <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-slate-500 text-[10px] uppercase tracking-wider">Caller</p>
                      <p className="text-white font-semibold text-sm truncate">{call.caller_name}</p>
                      <p className="text-slate-400 text-[11px]">{call.caller_phone}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 capitalize">
                        {call.sentiment}
                      </span>
                      <p className="text-slate-400 text-xs mt-1 font-mono">
                        {formatDuration(call.duration_seconds)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 p-3.5 flex flex-col items-center gap-2.5">
                  <StressGauge size="md" />
                  <div className="w-full grid grid-cols-2 gap-2 pt-1 border-t border-slate-800">
                    <div className="text-center">
                      <p className="text-slate-500 text-[10px]">Urgency</p>
                      <p
                        className={`text-sm font-bold ${
                          call.urgency_score >= 70
                            ? "text-red-400"
                            : call.urgency_score >= 45
                            ? "text-amber-400"
                            : "text-emerald-400"
                        }`}
                      >
                        {Math.round(call.urgency_score)}%
                      </p>
                    </div>
                    <div className="text-center">
                      <p className="text-slate-500 text-[10px]">Confidence</p>
                      <p className="text-sm font-bold text-cyan-400">
                        {Math.round(call.confidence_score)}%
                      </p>
                    </div>
                  </div>
                </div>

                <AudioUploadPanel />

                <AgentGuidance />
              </div>

              <div className="flex-1 flex flex-col min-w-0 min-h-[380px] lg:min-h-0">
                <LiveTranscript />
              </div>

              <div className="w-full lg:w-80 xl:w-96 shrink-0 flex flex-col overflow-hidden bg-slate-950/30 min-h-[340px] lg:min-h-0">
                <SuggestedQuestions />
              </div>
            </div>
          )}
        </div>
      </div>
    </AppLayout>
  );
}
