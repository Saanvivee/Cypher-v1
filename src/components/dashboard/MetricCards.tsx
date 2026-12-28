import type { LucideIcon } from "lucide-react";

type Metric = { label: string; value: string | number; detail: string; icon: LucideIcon };

export default function MetricCards({ metrics }: { metrics: Metric[] }) {
  return <div className="metric-grid" aria-label="Workspace summary">
    {metrics.map(({label, value, detail, icon: Icon}) => <div className="metric-card" key={label}>
      <span className="icon-tile"><Icon size={19}/></span>
      <div><p>{label}</p><strong>{value}</strong><small>{detail}</small></div>
    </div>)}
  </div>;
}
