import { ListChecks, RefreshCw, Layers, AlertTriangle, Clock } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import { useReviewQueue } from "../hooks/useReviewQueue";
import MetricCards from "../components/dashboard/MetricCards";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";

export default function SupervisorDashboard() {
  const { items, loading, error, refresh } = useReviewQueue();
  return <AppLayout><div className="page-width workspace">
    <div className="page-heading"><div><p className="eyebrow">Supervisor workspace</p><h1>Review queue</h1>
      <p className="page-description">Sessions ordered by the service's review priority.</p></div>
      <button className="secondary-action" disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? "spin" : ""}/> Refresh</button></div>
    <MetricCards metrics={[
      {label: "Loaded sessions", value: items.length, detail: "Current queue response", icon: Layers},
      {label: "High priority", value: items.filter(i => i.urgency_level === "high").length, detail: "Loaded sessions", icon: AlertTriangle},
      {label: "Critical priority", value: items.filter(i => i.urgency_level === "critical").length, detail: "Human review required", icon: Clock},
    ]}/>
    <section className="panel data-panel"><div className="panel-heading"><span className="icon-tile"><ListChecks size={19}/></span><div><h2>Queued sessions</h2><p>{items.length} loaded</p></div></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {!items.length && !error && <div className="simple-empty"><ListChecks size={26}/><h3>{loading ? "Loading queue…" : "Queue is empty"}</h3><p>Sessions appear after analysis is sent to the service.</p></div>}
      <div className="data-list">{items.map((item,i) => <div className="data-row" key={item.call_id}>
        <span className="rank">{i+1}</span><div className="data-row-main"><strong>{item.claim_type || "Unspecified"} session</strong>
        <small>{new Date(item.updated_at).toLocaleString()}</small></div><span className="status-pill">{item.urgency_level} priority</span>
        <span className="data-value">{Math.round(item.priority_score)} / 100</span></div>)}</div>
    </section>
    {!error && <PriorityChart items={items}/>}
  </div></AppLayout>;
}
