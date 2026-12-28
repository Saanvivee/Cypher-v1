import { useId } from "react";
import { Activity, BarChart3 } from "lucide-react";
import type { StressMetric } from "../../types";

const priorities = ["critical", "high", "medium", "low"] as const;

export function PriorityChart({ items }: { items: { urgency_level: string }[] }) {
  const counts = priorities.map(level => ({ level, count: items.filter(i => i.urgency_level.toLowerCase() === level).length }));
  const max = Math.max(1, ...counts.map(c => c.count));
  return <section className="panel chart-panel">
    <div className="panel-heading"><span className="icon-tile"><BarChart3 size={19}/></span>
      <div><h2>Priority distribution</h2><p>Counts in the loaded queue</p></div></div>
    {items.length ? <div className="priority-chart" role="img" aria-label={counts.map(c => `${c.level}: ${c.count}`).join(", ")}>
      {counts.map(({level, count}) => <div className="priority-row" key={level}>
        <span>{level}</span><div className="priority-track"><i className={level} style={{width: `${count / max * 100}%`}}/></div><strong>{count}</strong>
      </div>)}
    </div> : <p className="chart-empty">No sessions loaded yet.</p>}
  </section>;
}

export function StressTrend({ metrics }: { metrics: StressMetric[] }) {
  const gradient = useId().replace(/:/g, "");
  const points = metrics.filter(m => Number.isFinite(m.score) && !Number.isNaN(Date.parse(m.timestamp)))
    .slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const first = points[0], last = points[points.length - 1];
  const start = first ? Date.parse(first.timestamp) : 0;
  const duration = last ? Date.parse(last.timestamp) - start : 0;
  const coords = points.map((p, i) => ({
    x: 44 + 676 * (duration ? (Date.parse(p.timestamp) - start) / duration : i / Math.max(1, points.length - 1)),
    y: 152 - Math.max(0, Math.min(100, p.score)) * 1.3,
    point: p,
  }));
  const line = coords.map(p => `${p.x},${p.y}`).join(" ");
  const time = (value: string) => new Date(value).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", second: "2-digit"});
  return <section className="panel chart-panel">
    <div className="panel-heading"><span className="icon-tile"><Activity size={19}/></span>
      <div><h2>Voice estimate trend</h2><p>Caller audio segments in this session · 0–100</p></div></div>
    {points.length < 2 ? <p className="chart-empty">Capture at least two caller audio segments to see the trend.</p> :
      <div className="trend-chart">
        <svg viewBox="0 0 740 180" role="img" aria-label={`Voice estimate from ${Math.round(first.score)} to ${Math.round(last.score)} across ${points.length} segments`}>
          <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--teal)" stopOpacity=".28"/><stop offset="100%" stopColor="var(--teal)" stopOpacity=".02"/>
          </linearGradient></defs>
          {[0, 25, 50, 75, 100].map(v => <g key={v}>
            <line x1="44" x2="720" y1={152 - v * 1.3} y2={152 - v * 1.3} className="chart-gridline"/>
            <text x="36" y={156 - v * 1.3} textAnchor="end">{v}</text>
          </g>)}
          <polygon points={`44,152 ${line} 720,152`} fill={`url(#${gradient})`}/>
          <polyline points={line} fill="none" stroke="var(--teal)" strokeWidth="3" strokeLinejoin="round"/>
          {coords.map(({x, y, point}, i) => <circle key={i} cx={x} cy={y} r="3.5" fill="var(--teal)">
            <title>{time(point.timestamp)} · {Math.round(point.score)} / 100</title>
          </circle>)}
        </svg>
        <div className="chart-times"><span>{time(first.timestamp)}</span><span>{time(last.timestamp)}</span></div>
        <p className="field-help">Estimates can change with noise and recording conditions. Use for human review only.</p>
      </div>}
  </section>;
}
