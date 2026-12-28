import { useEffect, useState, useCallback } from "react";
import { ClipboardList, RefreshCw, AlertTriangle, CheckCircle2, ShieldAlert, ChevronDown, ChevronUp } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import { fetchAgentClaims, isMLBackendConfigured, type AgentClaimRecord } from "../../lib/mlApi";

const STATUS_STYLE: Record<string, string> = {
  escalated: "bg-red-500/20 text-red-300 border-red-500/30",
  under_review: "bg-amber-500/20 text-amber-300 border-amber-500/30",
  open: "bg-blue-500/20 text-blue-300 border-blue-500/30",
  pending_docs: "bg-purple-500/20 text-purple-300 border-purple-500/30",
  closed: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
};

export default function AgentClaimsTab() {
  const { state } = useApp();
  const { agent } = useAuth();
  const agentId = agent?.id ?? "agent_default";

  const [remoteClaims, setRemoteClaims] = useState<AgentClaimRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    if (!isMLBackendConfigured()) return;
    setLoading(true);
    setSyncError(null);
    try {
      const res = await fetchAgentClaims(agentId);
      setRemoteClaims(res.claims);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Unable to sync claims from ML API");
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    loadClaims();
  }, [loadClaims, state.agentClaims.length]);

  // Merge remote claims (authoritative) with local session claims so tab stays populated offline.
  const mergedMap = new Map<string, AgentClaimRecord>();
  for (const c of state.agentClaims) mergedMap.set(c.call_id, c);
  for (const c of remoteClaims) mergedMap.set(c.call_id, c);
  const claims = Array.from(mergedMap.values()).sort((a, b) => b.priority_score - a.priority_score);

  return (
    <div className="p-6 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-white font-semibold text-base flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-blue-400" />
            Assigned Agent Claims
          </h2>
          <p className="text-slate-400 text-xs mt-0.5">
            Prioritized claims for {agent?.name ?? "Agent"} · human-review-only flags (no automated fraud decisions)
          </p>
        </div>

        <button
          onClick={loadClaims}
          disabled={loading || !isMLBackendConfigured()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700/60 text-slate-200 text-xs transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Sync from ML API</span>
        </button>
      </div>

      {syncError && (
        <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
          Showing local session claims ({syncError})
        </div>
      )}

      {claims.length === 0 ? (
        <div className="rounded-2xl bg-slate-800/40 border border-slate-700/50 py-16 text-center">
          <ClipboardList className="w-10 h-10 text-slate-700 mx-auto mb-3" />
          <p className="text-slate-400 text-sm font-medium">No claims recorded for this agent yet</p>
          <p className="text-slate-500 text-xs mt-1">
            Start a simulated call or analyze a live mic/WAV clip to populate your prioritized claim queue.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {claims.map(claim => {
            const isOpen = expandedId === claim.claim_id;
            const statusClass = STATUS_STYLE[claim.status] ?? STATUS_STYLE.open;
            const answeredNotes = claim.qa_notes.filter(q => q.is_answered || q.answer_note);
            return (
              <div
                key={claim.claim_id}
                className="rounded-2xl bg-slate-800/60 border border-slate-700/50 overflow-hidden"
              >
                <button
                  onClick={() => setExpandedId(isOpen ? null : claim.claim_id)}
                  className="w-full text-left px-5 py-4 flex items-center gap-4 hover:bg-slate-800/90 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-white font-semibold text-sm">{claim.claim_id}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-700/70 text-slate-300 uppercase">
                        {claim.claim_type}
                      </span>
                      <span className={`text-[11px] px-2 py-0.5 rounded-full border capitalize ${statusClass}`}>
                        {claim.status.replace("_", " ")}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-900/70 text-slate-400 uppercase">
                        {claim.language}
                      </span>
                      {claim.flagged_for_human_review && (
                        <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <ShieldAlert className="w-3 h-3" />
                          Human Review Only
                        </span>
                      )}
                    </div>
                    {claim.summary && (
                      <p className="text-slate-400 text-xs mt-1.5 truncate">{claim.summary}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-5 shrink-0">
                    <div className="text-right">
                      <p className="text-[10px] text-slate-500">Priority</p>
                      <p className="text-sm font-bold text-blue-400">{Math.round(claim.priority_score)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-slate-500">Stress</p>
                      <p
                        className={`text-sm font-bold ${
                          claim.stress_score >= 70
                            ? "text-red-400"
                            : claim.stress_score >= 45
                            ? "text-amber-400"
                            : "text-emerald-400"
                        }`}
                      >
                        {Math.round(claim.stress_score)}%
                      </p>
                    </div>
                    <div className="text-right hidden sm:block">
                      <p className="text-[10px] text-slate-500">Q&A Noted</p>
                      <p className="text-sm font-semibold text-slate-300">{answeredNotes.length}</p>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-5 pb-4 pt-1 border-t border-slate-700/40 space-y-2.5 bg-slate-900/30">
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                      <span>Urgency: <strong className="text-slate-300 uppercase">{claim.urgency_level}</strong></span>
                      <span>·</span>
                      <span>Caller Ref: <code className="text-slate-300">{claim.caller_ref}</code></span>
                    </div>

                    {claim.qa_notes.length === 0 ? (
                      <p className="text-xs text-slate-500">No suggested Q&A notes attached yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {claim.qa_notes.map(note => (
                          <div
                            key={note.id}
                            className="rounded-lg bg-slate-800/70 border border-slate-700/40 px-3 py-2 text-xs"
                          >
                            <div className="flex items-start gap-2">
                              <CheckCircle2
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                  note.is_answered ? "text-emerald-400" : "text-slate-600"
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-slate-200">{note.question}</p>
                                {note.answer_note ? (
                                  <p className="text-emerald-300 mt-1">Answer: {note.answer_note}</p>
                                ) : (
                                  <p className="text-slate-500 mt-1">Not answered yet</p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
