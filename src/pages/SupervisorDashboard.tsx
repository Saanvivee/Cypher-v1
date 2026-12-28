import { useEffect, useState } from "react";
import { Activity, ArrowRight, ClipboardList, Gauge, ListChecks, RefreshCw, AlertTriangle } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import { useReviewQueue } from "../hooks/useReviewQueue";
import MetricCards from "../components/dashboard/MetricCards";
import CallContext from "../components/dashboard/CallContext";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";
import { fetchReviewCallContext, type AgentClaimRecord } from "../lib/mlApi";

export default function SupervisorDashboard() {
  const { items, loading, error, refresh } = useReviewQueue();
  const [selected, setSelected] = useState<string | null>(null);
  const [context, setContext] = useState<AgentClaimRecord | null>(null);
  const [contextError, setContextError] = useState("");
  const [contextLoading, setContextLoading] = useState(false);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    setContext(null); setContextError(""); setContextLoading(true);
    void fetchReviewCallContext(selected).then(result => {
      if (active) setContext(result.claim);
    }).catch(() => {
      if (active) setContextError("Recorded context is unavailable for this call.");
    }).finally(() => { if (active) setContextLoading(false); });
    return () => { active = false; };
  }, [selected]);
  const average = items.length ? Math.round(items.reduce((sum, i) => sum + i.priority_score, 0) / items.length) : "—";
  return <AppLayout><div className="page-width workspace supervisor-workspace">
    <div className="page-heading"><div><h1>Supervisor dashboard</h1>
      <p className="page-description">Monitor the review queue and inspect recorded call context.</p></div>
      <button className="secondary-action" disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? "spin" : ""}/> Refresh</button></div>
    <MetricCards metrics={[
      {label: "Queued sessions", value: error ? "—" : items.length, detail: "Loaded queue", icon: ListChecks},
      {label: "High priority", value: error ? "—" : items.filter(i => i.urgency_level === "high").length, detail: "Loaded sessions", icon: Activity},
      {label: "Critical priority", value: error ? "—" : items.filter(i => i.urgency_level === "critical").length, detail: "Review first", icon: AlertTriangle},
      {label: "Avg priority score", value: error ? "—" : average, detail: "Loaded queue · / 100", icon: Gauge},
    ]}/>
    <div className="supervisor-grid">
      <section className="panel monitor-panel"><div className="monitor-heading"><div><ListChecks size={18}/><h2>Call review monitor</h2></div><span>{items.length} sessions</span></div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {!items.length && !error && <div className="simple-empty"><ClipboardList size={26}/><h3>{loading ? "Loading queue…" : "Queue is empty"}</h3><p>Analyzed calls will appear here for review.</p></div>}
        <div className="monitor-list">{items.map(item => <button key={item.call_id} type="button"
          className={"monitor-row" + (selected === item.call_id ? " selected" : "")} aria-pressed={selected === item.call_id}
          onClick={() => setSelected(item.call_id)}>
          <span className="monitor-avatar"><ClipboardList size={17}/></span>
          <span className="monitor-name"><strong>{item.claim_type || "Unspecified"} session</strong><small>{new Date(item.updated_at).toLocaleString()}</small></span>
          <span className={"priority-badge " + item.urgency_level}>{item.urgency_level}</span>
          <span className="monitor-score"><small>Priority</small><strong>{Math.round(item.priority_score)}</strong></span>
          <ArrowRight size={16} className="monitor-arrow"/>
        </button>)}</div>
      </section>
      <div className="monitor-detail"><section className="panel detail-panel">
        <div className="monitor-heading"><div><ClipboardList size={18}/><h2>Call context</h2></div></div>
        {!selected ? <div className="simple-empty"><ClipboardList size={25}/><h3>Select a call</h3><p>Choose a session to inspect its recorded context.</p></div> :
          contextLoading ? <p className="chart-empty" role="status">Loading context…</p> : contextError ? <p className="inline-error" role="alert">{contextError}</p> : context && <CallContext call={context}/>}
      </section>{!error && <PriorityChart items={items}/>}</div>
    </div>
  </div></AppLayout>;
}
