import { BarChart3, RefreshCw } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import { useReviewQueue } from "../hooks/useReviewQueue";

export default function AnalyticsDashboard() {
  const { items, loading, error, refresh } = useReviewQueue();
  const groups = ["critical","high","medium","low"].map(level => ({level, count:items.filter(i => i.urgency_level === level).length}));
  return <AppLayout><div className="page-width workspace">
    <div className="page-heading"><div><p className="eyebrow">Supervisor workspace</p><h1>Queue overview</h1>
      <p className="page-description">A breakdown of the sessions currently loaded from the review queue.</p></div>
      <button className="secondary-action" disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? "spin" : ""}/> Refresh</button></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <section className="panel data-panel"><div className="panel-heading"><span className="icon-tile"><BarChart3 size={19}/></span><div><h2>Priority distribution</h2><p>{items.length} sessions loaded</p></div></div>
      <div className="distribution">{groups.map(g => <div className="distribution-row" key={g.level}>
        <span>{g.level}</span><div className="signal-track"><span style={{width:(items.length ? g.count/items.length*100 : 0)+"%"}}/></div><strong>{g.count}</strong>
      </div>)}</div>
    </section>
  </div></AppLayout>;
}
