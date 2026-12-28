import { Activity, AlertTriangle, ClipboardList, FileCheck2, FilePlus, ListChecks } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import RecordsTable from "../components/product/RecordsTable";
import MetricCards from "../components/dashboard/MetricCards";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";
import { useWorkspaceRecords } from "../hooks/useWorkspaceRecords";
import { useApp } from "../context/AppContext";

export default function Overview() {
  const { records, loading, error, refresh, supervisor, trackedClaims, reviewActionsAvailable } = useWorkspaceRecords();
  const { dispatch } = useApp();
  const days = new Map<string, number>();
  for (const record of records) {
    const date = new Date(record.updatedAt);
    if (Number.isFinite(date.getTime())) {
      const day = date.toISOString().slice(0, 10);
      days.set(day, (days.get(day) ?? 0) + 1);
    }
  }
  const activity = [...days.entries()].sort(([a],[b]) => a.localeCompare(b)).slice(-14);
  const max = Math.max(1, ...activity.map(([,count]) => count));
  const go = (page: "analysis" | "supervisor") => dispatch({ type: "SET_PAGE", payload: page });
  const value = (n: number) => loading || error ? "—" : n;
  return <AppLayout>
    <div className="product-heading"><div><p className="product-eyebrow">Workspace overview</p><h1>Insurance Intelligence</h1>
      <p>Monitor claims, analyze conversations and prioritize human review.</p></div>
      <div className="product-actions"><button className="product-secondary" disabled={!supervisor}
        title={!supervisor ? "Supervisor access required" : undefined} onClick={() => go("supervisor")}><ListChecks size={16}/> View review queue</button>
        <button className="product-primary" onClick={() => go("analysis")}><FilePlus size={17}/> New analysis</button></div>
    </div>
    <MetricCards metrics={[
      { label: "Total claims", value: supervisor ? (loading || error ? "—" : trackedClaims ?? "—") : value(new Set(records.flatMap(r => r.claimId ? [r.claimId] : [])).size), detail: supervisor ? "Service-tracked claims" : "Your loaded claims", icon: ClipboardList },
      { label: "Analyzed conversations", value: value(records.length), detail: supervisor ? "Loaded review queue" : "Loaded agent records", icon: FileCheck2 },
      { label: "High-risk cases", value: value(records.filter(r => r.risk === "high" || r.risk === "critical").length), detail: "High or critical priority", icon: AlertTriangle },
      { label: "Pending human reviews", value: supervisor && reviewActionsAvailable && !loading && !error
        ? records.filter(r => r.status === "pending" || r.status === "escalated").length : "—",
        detail: supervisor && reviewActionsAvailable ? "Loaded queue entries" : "Review state unavailable", icon: ListChecks },
    ]}/>
    <div className="product-charts">
      <section className="product-panel"><div className="product-panel-heading"><div><h2>Claims activity</h2><p>Loaded conversations by last update date · UTC</p></div><Activity size={19}/></div>
        {activity.length ? <div className="product-activity" role="img" aria-label={activity.map(([d,n]) => d + ": " + n).join(", ")}>
          {activity.map(([day,count]) => <div key={day} title={day + " · " + count}><span style={{height: (count / max * 100) + "%"}}/><small>{day.slice(5)}</small></div>)}
        </div> : <div className="product-empty"><Activity size={23}/><strong>No activity to display</strong><p>Recorded updates will appear here.</p></div>}
      </section>
      <PriorityChart items={records.map(r => ({ urgency_level: r.risk }))}/>
    </div>
    <RecordsTable records={records} supervisor={supervisor} loading={loading} error={error} refresh={refresh} reviewActionsAvailable={reviewActionsAvailable}/>
    <p className="product-footnote">Figures reflect loaded records{supervisor ? " from the latest 100 queue entries" : " for your account"}. Unavailable claim IDs and policyholder names are shown as a dash.</p>
  </AppLayout>;
}
