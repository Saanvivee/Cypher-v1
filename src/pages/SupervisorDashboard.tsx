import AppLayout from "../components/layout/AppLayout";
import RecordsTable from "../components/product/RecordsTable";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";
import { useWorkspaceRecords } from "../hooks/useWorkspaceRecords";

export default function SupervisorDashboard() {
  const data = useWorkspaceRecords();
  return <AppLayout><div className="product-heading"><div><p className="product-eyebrow">Human oversight</p><h1>Review queue</h1>
    <p>Prioritize queued conversations and inspect recorded evidence.</p></div></div>
    <RecordsTable {...data} title="Queued conversations" queueOnly/>
    {!data.error && <div className="product-review-chart"><PriorityChart items={data.records.map(r => ({ urgency_level: r.risk }))}/></div>}
    <p className="product-footnote">The service returns up to 100 queue entries. {data.reviewActionsAvailable
      ? "Review actions are saved to persistent storage." : "Review actions require the Supabase review migration and authenticated API."}</p>
  </AppLayout>;
}
