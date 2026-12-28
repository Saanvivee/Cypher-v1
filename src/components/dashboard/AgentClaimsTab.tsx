import { useEffect, useState, useCallback } from "react";
import { History, ChevronDown, RefreshCw } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import { fetchAgentClaims, isMLBackendConfigured, type AgentClaimRecord } from "../../lib/mlApi";

export default function AgentClaimsTab() {
  const { state } = useApp();
  const { agent } = useAuth();
  const [remote, setRemote] = useState<AgentClaimRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!agent?.id || !isMLBackendConfigured()) return;
    setLoading(true); setError("");
    try { setRemote((await fetchAgentClaims(agent.id)).claims); }
    catch { setError("Could not refresh the service. Showing this browser's sessions."); }
    finally { setLoading(false); }
  }, [agent?.id]);
  useEffect(() => { void load(); }, [load]);
  const all = new Map<string, AgentClaimRecord>();
  for (const c of remote) all.set(c.call_id, c);
  for (const c of state.agentClaims.filter(c => c.agent_id === agent?.id)) {
    const old = all.get(c.call_id);
    if (!old || c.updated_at >= old.updated_at) all.set(c.call_id, c);
  }
  const records = [...all.values()].sort((a,b) => b.updated_at.localeCompare(a.updated_at));
  return <div className="history-content">
    <div className="history-heading"><div><h2>Session history</h2><p>Recorded analysis and saved answers.</p></div>
      {isMLBackendConfigured() && <button className="secondary-action compact" disabled={loading} onClick={() => void load()}><RefreshCw size={15} className={loading ? "spin" : ""}/> Refresh</button>}</div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!records.length ? <div className="simple-empty"><History size={25}/><h3>No sessions yet</h3><p>Completed analysis will appear here.</p></div> :
      <div className="history-list">{records.map(c => <details key={c.call_id} className="history-row">
        <summary><span className="history-row-main"><strong>{c.claim_type.charAt(0).toUpperCase() + c.claim_type.slice(1)} session</strong>
          <small>{new Date(c.updated_at).toLocaleString()}</small></span><span className="status-pill">{c.urgency_level} priority</span><ChevronDown size={17}/></summary>
        <div className="history-details"><p>{c.summary || "No summary recorded."}</p>
          {c.qa_notes.filter(n => n.is_answered).map(n => <div key={n.id}><strong>{n.question}</strong>
            {n.answer_note && <p>Caller · {n.answer_note}</p>}{n.agent_response && <p>Agent · {n.agent_response}</p>}</div>)}</div>
      </details>)}</div>}
  </div>;
}
