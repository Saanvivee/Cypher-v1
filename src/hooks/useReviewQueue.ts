import { useCallback, useEffect, useState } from "react";
import { fetchReviewQueue, isMLBackendConfigured, type ReviewQueueItem } from "../lib/mlApi";

export function useReviewQueue() {
  const [items, setItems] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    if (!isMLBackendConfigured()) { setError("Connect the ML API to load the review queue."); return; }
    setLoading(true); setError("");
    try { setItems((await fetchReviewQueue()).queue); }
    catch { setError("Could not load the review queue. Check the API connection and your role."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return { items, loading, error, refresh };
}
