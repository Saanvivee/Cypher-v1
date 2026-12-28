import { useEffect, useState } from "react";
import { AudioLines, FileText, RefreshCw } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { getMLApiUrl } from "../../lib/mlApi";

type Health = {
  model_status?: { hubert?: string; roberta?: string };
};

export default function ModelStatusPanel() {
  const { state } = useApp();
  const [health, setHealth] = useState<Health | null>(null);
  const [status, setStatus] = useState<"unconfigured" | "loading" | "online" | "offline">(
    getMLApiUrl() ? "loading" : "unconfigured"
  );
  const [refresh, setRefresh] = useState(0);
  const url = getMLApiUrl();
  useEffect(() => {
    if (!url) return;
    let mounted = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    fetch(`${url}/health`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Health check failed"); return response.json() as Promise<Health>; })
      .then(data => { if (mounted && !controller.signal.aborted) { setHealth(data); setStatus("online"); } })
      .catch(() => { if (mounted) { setHealth(null); setStatus("offline"); } })
      .finally(() => window.clearTimeout(timer));
    return () => { mounted = false; window.clearTimeout(timer); controller.abort(); };
  }, [url, refresh]);
  const models = [
    { name: "HuBERT", detail: "Speech features", key: "hubert" as const, backend: "hubert_torch", used: state.activeCall.modelBackends?.speech, icon: AudioLines },
    { name: "XLM-RoBERTa", detail: "Transcript analysis", key: "roberta" as const, backend: "roberta_torch", used: state.activeCall.modelBackends?.text, icon: FileText },
  ];
  return <section className="panel model-panel" aria-label="Model status">
    <div className="model-panel-heading"><div><p className="eyebrow">Analysis</p><h2>Model status</h2></div>
      {url && <button className="icon-button" aria-label="Refresh model status" disabled={status === "loading"}
        onClick={() => { setStatus("loading"); setRefresh(n => n + 1); }}><RefreshCw size={16} className={status === "loading" ? "spin" : ""}/></button>}
    </div>
    <div className="model-cards">{models.map(({name, detail, key, backend, used, icon: Icon}) => {
      const loaded = health?.model_status?.[key] === "loaded";
      const label = status === "unconfigured" ? "API not configured" : status === "loading" ? "Checking service" :
        status === "offline" ? "Service unavailable" : used === backend ? "Used in latest segment" :
        loaded ? "Loaded · awaiting input" : health?.model_status?.[key] === "checkpoint_load_failed" ? "Checkpoint failed to load" :
        health?.model_status?.[key] === "checkpoint_missing" ? "Fallback · no checkpoint" : "Status unavailable";
      return <div className="model-row" key={key}><span className="icon-tile"><Icon size={17}/></span>
        <div><strong>{name}</strong><small>{detail}</small><span className="model-state">{label}</span></div>
      </div>;
    })}</div>
  </section>;
}
