import { useState } from "react";
import { AudioLines, LayoutDashboard, History, Radio, MessagesSquare, ListChecks, Cpu, ArrowDown } from "lucide-react";
import { useApp } from "../context/AppContext";
import AppLayout from "../components/layout/AppLayout";
import CallControls from "../components/dashboard/CallControls";
import LiveTranscript from "../components/dashboard/LiveTranscript";
import SuggestedQuestions from "../components/dashboard/SuggestedQuestions";
import AudioUploadPanel from "../components/dashboard/AudioUploadPanel";
import AgentClaimsTab from "../components/dashboard/AgentClaimsTab";
import MetricCards from "../components/dashboard/MetricCards";
import ModelStatusPanel from "../components/dashboard/ModelStatusPanel";
import { StressTrend } from "../components/dashboard/WorkspaceCharts";
import { useAuth } from "../context/AuthContext";

export default function AgentDashboard() {
  const { state, dispatch, notify } = useApp();
  const { agent, enableSupervisor } = useAuth();
  const [enabling, setEnabling] = useState(false);
  const [tab, setTab] = useState<"live" | "history">("live");
  const { call, stressResult, transcripts, questions, analysisEngine } = state.activeCall;
  return <AppLayout><div className="workspace page-width">
    <div className="page-heading">
      <div><p className="eyebrow">Claims workspace</p><h1>Live workspace</h1>
        <p className="page-description">Capture conversations and review the next questions.</p></div>
      <div className="heading-actions"><CallControls/>
        {tab === "live" && !state.isRecording && <a className="workspace-shortcut" href="#audio-input">
          Audio setup <ArrowDown size={15}/></a>}
      </div>
    </div>
    {agent?.role === "agent" && <div className="role-notice"><span>Supervisor access includes shared claim records.</span>
      <button className="secondary-action compact" disabled={enabling || state.isRecording || state.activeCall.isProcessing} onClick={async () => {
        setEnabling(true);
        try {
          const result = await enableSupervisor();
          if (result.error) notify(result.error, "error");
          else dispatch({ type: "SET_PAGE", payload: "supervisor" });
        } catch { notify("Could not enable supervisor access.", "error"); }
        finally { setEnabling(false); }
      }}>Enable supervisor view</button></div>}
    <MetricCards metrics={[
      {label: "Session", value: call ? "Active" : "Ready", detail: "Current workspace", icon: Radio},
      {label: "Transcript turns", value: transcripts.length, detail: "Current session", icon: MessagesSquare},
      {label: "Open questions", value: questions.filter(q => !q.is_answered).length, detail: "Follow-ups pending", icon: ListChecks},
      {label: "Analysis engine", value: analysisEngine === "ml_api" ? "API" : analysisEngine === "browser_dsp" ? "Browser" : analysisEngine === "supabase_edge" ? "Edge" : "Idle", detail: "Latest analysis", icon: Cpu},
    ]}/>
    <div className="workspace-tabs" role="tablist" aria-label="Workspace views">
      <button role="tab" aria-selected={tab === "live"} className={tab === "live" ? "tab active" : "tab"} onClick={() => setTab("live")}><LayoutDashboard size={16}/> Live console</button>
      <button role="tab" aria-selected={tab === "history"} className={tab === "history" ? "tab active" : "tab"}
        disabled={state.isRecording || state.activeCall.isProcessing}
        title={state.isRecording ? "Stop recording before opening history" : "View session history"}
        onClick={() => setTab("history")}><History size={16}/> Session history</button>
    </div>
    <div className="workspace-grid" style={{display: tab === "live" ? undefined : "none"}}>
      <div className="input-column">
        <AudioUploadPanel/>
      </div>
      <LiveTranscript/>
      <div className="insights-column">
        <section className="panel signal-panel">
          <div className="panel-heading"><span className="icon-tile"><AudioLines size={19}/></span><div><h2>Voice signals</h2><p>Caller audio estimates</p></div></div>
          {stressResult ? <><div className="signal-score"><strong>{Math.round(stressResult.score)}</strong><span>/ 100 stress estimate</span></div>
            <div className="signal-track"><span style={{width: Math.max(0, Math.min(100, stressResult.score)) + "%"}}/></div>
            <dl className="signal-details"><div><dt>Background noise</dt><dd>{stressResult.ambient_noise_level || "—"}</dd></div>
              <div><dt>Voice change</dt><dd>{stressResult.tone_change_delta?.toFixed(2) ?? "—"}</dd></div></dl></> :
            <p className="field-help">Signals appear when caller audio is captured.</p>}
          <p className="field-help">Estimates can be affected by noise. Review them alongside the conversation.</p>
        </section>
        <ModelStatusPanel/>
        <SuggestedQuestions key={call?.id ?? "idle"}/>
      </div>
    </div>
    {tab === "live" && <StressTrend metrics={state.activeCall.stressMetrics}/>}
    {tab === "history" && <section className="panel history-panel"><AgentClaimsTab/></section>}
  </div></AppLayout>;
}
