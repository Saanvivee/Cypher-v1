import type { LucideIcon } from "lucide-react";

type Metric = { label: string; value: string | number; detail: string; icon: LucideIcon };

export default function MetricCards({ metrics }: { metrics: Metric[] }) {
  return <div className="metric-grid" aria-label="Workspace summary">
    {metrics.map(({label, value, detail, icon: Icon}) => <div className="metric-card" key={label}>
      <div className="metric-content"><p>{label}</p><strong>{value}</strong><small>{detail}</small></div>
      <span className="metric-icon" aria-hidden="true"><Icon size={19}/></span>
    </div>)}
  </div>;
}
