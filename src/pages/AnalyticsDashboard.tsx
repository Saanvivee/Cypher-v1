import { RefreshCw } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import { useReviewQueue } from "../hooks/useReviewQueue";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";

export default function AnalyticsDashboard() {
  const { items, loading, error, refresh } = useReviewQueue();
  return <AppLayout><div className="page-width workspace">
    <div className="page-heading"><div><p className="eyebrow">Supervisor workspace</p><h1>Queue overview</h1>
      <p className="page-description">A breakdown of the sessions currently loaded from the review queue.</p></div>
      <button className="secondary-action" disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? "spin" : ""}/> Refresh</button></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!error && <PriorityChart items={items}/>}
  </div></AppLayout>;
}
