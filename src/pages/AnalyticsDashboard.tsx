import { useState } from "react";
import { Activity, AlertTriangle, BarChart3, ClipboardList, Gauge, RefreshCw } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import MetricCards from "../components/dashboard/MetricCards";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";
import { useReviewQueue } from "../hooks/useReviewQueue";
import type { ReviewQueueItem } from "../lib/mlApi";

type Period = "24h" | "7d" | "all";

function buckets(items: ReviewQueueItem[], period: Period, now: number) {
  const hour = 60 * 60 * 1000;
  const step = period === "24h" ? hour : 24 * hour;
  const groups = new Map<number, ReviewQueueItem[]>();
  for (const item of items) {
    const date = new Date(item.updated_at);
    if (!Number.isFinite(date.getTime())) continue;
    if (period !== "all" && (date.getTime() > now || date.getTime() < now - (period === "24h" ? 24 : 168) * hour)) continue;
    const key = Math.floor(date.getTime() / step) * step;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b).map(([time, rows]) => {
    const scores = rows.flatMap(row => typeof row.stress === "number" && Number.isFinite(row.stress) ? [row.stress] : []);
    return { time, count: rows.length, average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null };
  });
}

function AnalyticsCharts({ items, period, now }: { items: ReviewQueueItem[]; period: Period; now: number }) {
  const groups = buckets(items, period, now);
  const max = Math.max(1, ...groups.map(g => g.count));
  const types = [...new Set(items.map(i => i.claim_type || "Unspecified"))]
    .map(type => ({ type, count: items.filter(i => (i.claim_type || "Unspecified") === type).length }))
    .sort((a, b) => b.count - a.count);
  const label = (time: number) => new Date(time).toLocaleString([], period === "24h" ? { hour: "numeric" } : { month: "short", day: "numeric" });
  const scored = groups.filter((g): g is typeof g & { average: number } => g.average !== null);
  const firstTime = scored[0]?.time ?? 0, lastTime = scored[scored.length - 1]?.time ?? firstTime;
  const points = scored.map(g => ({ x: 38 + 550 * (g.time - firstTime) / Math.max(1, lastTime - firstTime), y: 150 - Math.max(0, Math.min(100, g.average)) * 1.3 }));
  return <>
    <div className="analytics-charts">
      <section className="panel analytics-panel"><div className="analytics-heading"><div><h2>Session updates</h2><p>Loaded sessions by {period === "24h" ? "hour" : "day"} with updates</p></div><BarChart3 size={18}/></div>
        {groups.length ? <div className="volume-chart" role="img" aria-label={groups.map(g => `${label(g.time)}: ${g.count}`).join(", ")}>
          {groups.map(g => <div className="volume-column" key={g.time} title={`${label(g.time)} · ${g.count} sessions`}>
            <span style={{height: `${g.count / max * 100}%`}}/>
          </div>)}
        </div> : <p className="chart-empty">No sessions in this period.</p>}
        {groups.length > 0 && <div className="chart-times"><span>{label(groups[0].time)}</span><span>{label(groups[groups.length - 1].time)}</span></div>}
      </section>
      <section className="panel analytics-panel"><div className="analytics-heading"><div><h2>Stress estimate trend</h2><p>Average recorded estimate by update period · 0–100</p></div><Activity size={18}/></div>
        {points.length > 1 ? <><svg className="analytics-line" viewBox="0 0 600 170" role="img" aria-label="Average stress estimate trend">
          {[0, 25, 50, 75, 100].map(v => <g key={v}><line x1="38" x2="588" y1={150 - v * 1.3} y2={150 - v * 1.3} className="chart-gridline"/>
            <text x="30" y={154 - v * 1.3} textAnchor="end">{v}</text></g>)}
          <polyline points={points.map(p => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#ef666d" strokeWidth="3" strokeLinejoin="round"/>
          {points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="3" fill="#ef666d"><title>{label(scored[i].time)} · {Math.round(scored[i].average)}</title></circle>)}
        </svg><div className="chart-times"><span>{label(scored[0].time)}</span><span>{label(scored[scored.length - 1].time)}</span></div></> :
          <p className="chart-empty">At least two update periods are needed for a trend.</p>}
      </section>
    </div>
    <div className="analytics-breakdowns"><section className="panel analytics-panel"><div className="analytics-heading"><div><h2>Claims by type</h2><p>Loaded sessions in this period</p></div></div>
      {types.length ? <div className="type-bars">{types.map(({type, count}) => <div key={type}><span>{type}</span><div><i style={{width: `${count / Math.max(1, items.length) * 100}%`}}/></div><strong>{count}</strong></div>)}</div> : <p className="chart-empty">No claims to display.</p>}
    </section><PriorityChart items={items}/></div>
  </>;
}

export default function AnalyticsDashboard() {
  const { items, loading, error, refresh } = useReviewQueue();
  const [period, setPeriod] = useState<Period>("24h");
  const [now, setNow] = useState(Date.now);
  const hours = period === "24h" ? 24 : 168;
  const filtered = items.filter(i => {
    const time = Date.parse(i.updated_at);
    return Number.isFinite(time) && (period === "all" || (time <= now && time >= now - hours * 3600000));
  });
  const estimates = filtered.flatMap(i => typeof i.stress === "number" && Number.isFinite(i.stress) ? [i.stress] : []);
  const avgStress = estimates.length ? Math.round(estimates.reduce((sum, s) => sum + s, 0) / estimates.length) : "—";
  return <AppLayout><div className="page-width workspace analytics-workspace">
    <div className="page-heading"><div><h1>Analytics dashboard</h1><p className="page-description">Review queue trends and priority insights.</p></div>
      <div className="heading-actions"><select aria-label="Analytics period" className="control period-select" value={period} onChange={e => setPeriod(e.target.value as Period)}>
        <option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="all">All loaded</option></select>
        <button className="secondary-action" disabled={loading} onClick={() => { setNow(Date.now()); void refresh(); }}><RefreshCw size={16} className={loading ? "spin" : ""}/> Refresh</button></div>
    </div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <MetricCards metrics={[
      {label: "Sessions", value: error ? "—" : filtered.length, detail: "Loaded in period", icon: ClipboardList},
      {label: "High priority", value: error ? "—" : filtered.filter(i => i.urgency_level === "high").length, detail: "Review queue", icon: Activity},
      {label: "Critical priority", value: error ? "—" : filtered.filter(i => i.urgency_level === "critical").length, detail: "Review queue", icon: AlertTriangle},
      {label: "Avg stress estimate", value: error ? "—" : avgStress, detail: "Recorded estimates · / 100", icon: Gauge},
    ]}/>
    {!error && <AnalyticsCharts items={filtered} period={period} now={now}/>}
    <p className="field-help">Based on the latest review queue response, limited to 100 sessions. Dates reflect the last update.</p>
  </div></AppLayout>;
}
