import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useApp } from "../context/AppContext";
import { fetchAgentClaims, fetchReviewQueue, isMLBackendConfigured, type AgentClaimRecord, type ReviewQueueItem, type ReviewState } from "../lib/mlApi";

export interface WorkspaceRecord {
  callId: string;
  claimId?: string;
  type: string;
  language?: string;
  risk: ReviewQueueItem["urgency_level"];
  status?: string;
  policyholder?: string;
  updatedAt: string;
  priority: number;
  flagged: boolean;
  claim?: AgentClaimRecord;
  review?: ReviewState;
}

function fromClaim(c: AgentClaimRecord): WorkspaceRecord {
  return { callId: c.call_id, claimId: c.claim_id, type: c.claim_type, language: c.language,
    risk: c.urgency_level, status: c.status, updatedAt: c.updated_at, priority: c.priority_score,
    flagged: c.flagged_for_human_review, claim: c };
}

export function useWorkspaceRecords() {
  const { agent } = useAuth();
  const { state } = useApp();
  const supervisor = agent?.role === "supervisor" || agent?.role === "admin";
  const [remote, setRemote] = useState<WorkspaceRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [trackedClaims, setTrackedClaims] = useState<number | null>(null);
  const [reviewActionsAvailable, setReviewActionsAvailable] = useState(false);
  const refresh = useCallback(async () => {
    if (!agent?.id) return;
    if (!isMLBackendConfigured()) { setError("Connect the ML API to load records."); return; }
    setLoading(true); setError("");
    try {
      if (supervisor) {
        const { queue, metrics, reviews, review_actions_available } = await fetchReviewQueue();
        const reviewMap = new Map((reviews ?? []).map(r => [r.call_id, r]));
        setReviewActionsAvailable(Boolean(review_actions_available));
        setTrackedClaims(typeof metrics?.total_tracked_claims === "number" ? metrics.total_tracked_claims : null);
        setRemote(queue.map(q => ({ callId: q.call_id, type: q.claim_type, risk: q.urgency_level,
          priority: q.priority_score, updatedAt: q.updated_at, flagged: true,
          status: review_actions_available ? reviewMap.get(q.call_id)?.status ?? "pending" : "queued",
          review: reviewMap.get(q.call_id) })));
      } else {
        const { claims } = await fetchAgentClaims(agent.id);
        setRemote(claims.map(fromClaim));
      }
    } catch { setError("Could not load records from the service. Check your connection and access."); }
    finally { setLoading(false); }
  }, [agent?.id, supervisor]);
  useEffect(() => { setRemote([]); setTrackedClaims(null); setReviewActionsAvailable(false); void refresh(); }, [refresh]);
  const merged = new Map(remote.map(r => [r.callId, r]));
  for (const c of state.agentClaims) {
    if (supervisor) break;
    if (c.agent_id !== agent?.id) continue;
    const existing = merged.get(c.call_id);
    if (!existing || c.updated_at >= existing.updatedAt) merged.set(c.call_id, fromClaim(c));
  }
  return { records: [...merged.values()].sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)),
    loading, error, refresh, supervisor, trackedClaims, reviewActionsAvailable };
}
