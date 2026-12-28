import { useEffect, useState } from "react";
import { getMLApiUrl } from "../lib/mlApi";

export interface ServiceHealth {
  status: string;
  backends?: Record<string, string>;
  model_status?: Record<string, string>;
  governance?: { human_review_only?: boolean; audit_chain_valid?: boolean };
  audio_constraints?: { formats: string[]; max_seconds: number; max_bytes: number };
}

export function useServiceHealth() {
  const url = getMLApiUrl();
  const [health, setHealth] = useState<ServiceHealth | null>(null);
  const [status, setStatus] = useState<"unconfigured" | "connecting" | "online" | "offline">(url ? "connecting" : "unconfigured");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    let active = true;
    void fetch(`${url}/health`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Health unavailable");
      const data = await response.json() as ServiceHealth;
      if (active) { setHealth(data); setStatus(data.status === "ok" ? "online" : "offline"); }
    }).catch(() => { if (active) { setHealth(null); setStatus("offline"); } })
      .finally(() => window.clearTimeout(timer));
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [url, revision]);
  return { health, status, refresh: () => { if (url) { setStatus("connecting"); setRevision(r => r + 1); } } };
}
