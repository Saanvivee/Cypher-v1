import { ShieldAlert } from "lucide-react";
import { useApp } from "../../context/AppContext";

interface StressGaugeProps {
  score?: number;
  level?: string;
  label?: string;
  size?: "sm" | "md" | "lg";
}

export default function StressGauge({ score, level, label = "Stress Score", size = "lg" }: StressGaugeProps) {
  const { state } = useApp();
  const stressResult = state.activeCall.stressResult;
  const displayScore = Math.max(0, Math.min(100, score ?? state.activeCall.call?.stress_level ?? 0));
  const displayLevel =
    level ??
    stressResult?.level ??
    (displayScore >= 80 ? "critical" : displayScore >= 65 ? "high" : displayScore >= 35 ? "moderate" : "low");

  const dimensions = { sm: 84, md: 120, lg: 156 };
  const dim = dimensions[size];
  const cx = dim / 2;
  const cy = dim / 2;
  const r = dim / 2 - 12;
  const strokeWidth = size === "lg" ? 10 : 8;

  const circumference = 2 * Math.PI * r;
  const arcLength = circumference * 0.75; // 270 deg sweep
  const offset = arcLength - (displayScore / 100) * arcLength;

  const colorMap: Record<string, { stroke: string; text: string; bg: string }> = {
    low: { stroke: "#10B981", text: "text-emerald-400", bg: "bg-emerald-500/10" },
    moderate: { stroke: "#F59E0B", text: "text-amber-400", bg: "bg-amber-500/10" },
    high: { stroke: "#EF4444", text: "text-red-400", bg: "bg-red-500/10" },
    critical: { stroke: "#DC2626", text: "text-red-400", bg: "bg-red-500/15" },
  };

  const colors = colorMap[displayLevel] ?? colorMap.low;
  // SVG circles start at 3 o'clock (0 deg); rotating +135 deg places the 270 deg arc symmetrically at the top with gap at bottom.
  const rotation = 135;

  const fontSize = size === "lg" ? 30 : size === "md" ? 22 : 17;
  const subFontSize = size === "lg" ? 11 : 9;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className={`relative rounded-2xl p-3 ${colors.bg} border border-slate-700/40`}>
        <svg width={dim} height={dim} viewBox={`0 0 ${dim} ${dim}`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="#1e293b"
            strokeWidth={strokeWidth}
            strokeDasharray={`${arcLength} ${circumference}`}
            strokeDashoffset={0}
            strokeLinecap="round"
            transform={`rotate(${rotation}, ${cx}, ${cy})`}
          />
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={colors.stroke}
            strokeWidth={strokeWidth}
            strokeDasharray={`${arcLength} ${circumference}`}
            strokeDashoffset={offset}
            strokeLinecap="round"
            transform={`rotate(${rotation}, ${cx}, ${cy})`}
            style={{ transition: "stroke-dashoffset 0.55s ease, stroke 0.35s ease" }}
          />
          <text
            x={cx}
            y={cy - 4}
            textAnchor="middle"
            dominantBaseline="middle"
            fill={colors.stroke}
            fontSize={fontSize}
            fontWeight="700"
            fontFamily="system-ui"
          >
            {Math.round(displayScore)}
          </text>
          <text
            x={cx}
            y={cy + fontSize / 2 + 5}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#94a3b8"
            fontSize={subFontSize}
            fontFamily="system-ui"
          >
            / 100
          </text>
        </svg>
      </div>

      <div className="text-center space-y-1">
        <p className="text-slate-400 text-[11px]">{label}</p>
        <div className="flex items-center justify-center gap-1.5 flex-wrap">
          <span className={`text-xs font-semibold capitalize ${colors.text}`}>
            {displayLevel}
          </span>
          {stressResult?.emotion_label && (
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 capitalize">
              {stressResult.emotion_label}
            </span>
          )}
        </div>
        {displayScore >= 65 && (
          <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
            <ShieldAlert className="w-3 h-3" />
            Human Review Only
          </span>
        )}
      </div>
    </div>
  );
}
