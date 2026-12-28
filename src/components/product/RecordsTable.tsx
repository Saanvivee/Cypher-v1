import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownUp, ArrowRight, FileText, RefreshCw, X } from "lucide-react";
import { applyReviewAction, fetchReviewCallContext, type AgentClaimRecord, type ReviewAction, type ReviewState } from "../../lib/mlApi";
import type { WorkspaceRecord } from "../../hooks/useWorkspaceRecords";
import CallContext from "../dashboard/CallContext";
import { formatDate } from "../../lib/presentation";
import { useAuth } from "../../context/AuthContext";
import { useApp } from "../../context/AppContext";

export function RiskBadge({ risk }: { risk: string }) {
  return <span className={"product-badge risk-" + risk}><i/>{risk ? risk[0].toUpperCase() + risk.slice(1) : "Unknown"}</span>;
}
function CaseDrawer({ record, supervisor, actionsAvailable, close, refresh }: {
  record: WorkspaceRecord; supervisor: boolean; actionsAvailable: boolean; close: () => void; refresh: () => Promise<void>;
}) {
  const { agent } = useAuth();
  const { notify } = useApp();
  const [review, setReview] = useState<ReviewState | undefined>(record.review);
  const [acting, setActing] = useState(false);
  const [claim, setClaim] = useState<AgentClaimRecord | null>(record.claim ?? null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!record.claim && supervisor);
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const items = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), summary, a[href], input:not(:disabled)") ?? []);
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("keydown", key); previous?.focus(); };
  }, [close]);
  useEffect(() => {
    if (record.claim || !supervisor) return;
    let active = true;
    void fetchReviewCallContext(record.callId).then(r => { if (active) setClaim(r.claim); })
      .catch(() => { if (active) setError("Recorded context is unavailable for this conversation."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [record, supervisor]);
  const act = async (action: ReviewAction) => {
    const message = action === "assign" ? "Assign this conversation to your account?"
      : action === "review" ? "Mark this conversation as reviewed?" : "Escalate this conversation for further review?";
    if (!window.confirm(message)) return;
    setActing(true);
    try {
      const updated = await applyReviewAction(record.callId, action);
      setReview(updated);
      notify("Review action saved.", "success");
      await refresh();
    } catch { notify("Could not save the review action. Check your access and review storage.", "error"); }
    finally { setActing(false); }
  };
  return <div className="product-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
    <section ref={drawerRef} className="product-drawer" role="dialog" aria-modal="true" aria-labelledby="case-title">
      <header><div><p className="product-eyebrow">Case details</p><h2 id="case-title">{record.claimId ?? record.callId}</h2></div>
        <button ref={closeRef} className="product-icon" aria-label="Close case details" onClick={close}><X size={19}/></button></header>
      <RiskBadge risk={record.risk}/>
      {loading ? <p role="status">Loading recorded context…</p> : error ? <p role="alert">{error}</p> : claim ? <CallContext call={claim}/> : <p>Recorded context is unavailable.</p>}
      <p className="product-callout">AI estimates can be inaccurate. A human must review the underlying evidence before making a decision.</p>
      {supervisor && <section className="product-review-controls"><h3>Human review controls</h3>
        {actionsAvailable && claim ? <>
          <p className="product-muted">Status · {review?.status ?? "pending"}{review?.assigned_to === agent?.id ? " · Assigned to you" : ""}</p>
          <div className="product-actions">
            <button className="product-secondary" disabled={acting || review?.assigned_to === agent?.id} onClick={() => void act("assign")}>Assign to me</button>
            <button className="product-secondary" disabled={acting || review?.status === "reviewed"} onClick={() => void act("review")}>Mark reviewed</button>
            <button className="product-secondary" disabled={acting || review?.status === "escalated"} onClick={() => void act("escalate")}>Escalate</button>
          </div>
        </> : <p className="product-muted">Review actions require recorded context and connected persistent review storage.</p>}
      </section>}
    </section>
  </div>;
}

export default function RecordsTable({ records, supervisor, loading, error, refresh, reviewActionsAvailable = false, queueOnly = false, title = "Recent analyses" }: {
  records: WorkspaceRecord[]; supervisor: boolean; loading: boolean; error: string; refresh: () => Promise<void>;
  reviewActionsAvailable?: boolean; queueOnly?: boolean; title?: string;
}) {
  const [search, setSearch] = useState("");
  const [risk, setRisk] = useState("all");
  const [status, setStatus] = useState(queueOnly ? "open" : "all");
  const [language, setLanguage] = useState("all");
  const [date, setDate] = useState("");
  const [sort, setSort] = useState<"date" | "risk" | "id">("date");
  const [ascending, setAscending] = useState(false);
  const [selected, setSelected] = useState<WorkspaceRecord | null>(null);
  const close = useCallback(() => setSelected(null), []);
  const levels = ["low", "medium", "high", "critical"];
  const filtered = records.filter(r => (!search || [r.callId, r.claimId, r.type, r.language].join(" ").toLowerCase().includes(search.toLowerCase()))
    && (risk === "all" || r.risk === risk) && (status === "all" || (status === "open" ? r.status !== "reviewed" : r.status === status))
    && (language === "all" || r.language === language) && (!date || r.updatedAt.slice(0,10) === date))
    .sort((a,b) => (ascending ? 1 : -1) * (sort === "risk" ? levels.indexOf(a.risk) - levels.indexOf(b.risk)
      : sort === "id" ? (a.claimId ?? a.callId).localeCompare(b.claimId ?? b.callId) : a.updatedAt.localeCompare(b.updatedAt)));
  const changeSort = (key: typeof sort) => { if (key === sort) setAscending(v => !v); else { setSort(key); setAscending(false); } };
  return <section className="product-panel">
    <div className="product-panel-heading"><div><h2>{title}</h2><p>Recorded conversations and their latest assessment.</p></div>
      <button className="product-secondary" disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} className={loading ? "spin" : ""}/> Refresh</button></div>
    <div className="product-filters">
      <input aria-label="Search records" placeholder="Search claim or conversation…" value={search} onChange={e => setSearch(e.target.value)}/>
      <select aria-label="Filter risk" value={risk} onChange={e => setRisk(e.target.value)}><option value="all">All risks</option>{levels.map(v => <option key={v} value={v}>{v}</option>)}</select>
      <select aria-label="Filter status" value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option>
        {queueOnly && <option value="open">Awaiting review</option>}
        {[...new Set(records.flatMap(r => r.status ? [r.status] : []))].map(v => <option key={v} value={v}>{v.replace(/_/g, " ")}</option>)}</select>
      <select aria-label="Filter language" value={language} onChange={e => setLanguage(e.target.value)}><option value="all">All languages</option>
        {[...new Set(records.flatMap(r => r.language ? [r.language] : []))].map(v => <option key={v}>{v}</option>)}</select>
      <input type="date" aria-label="Filter by update date" value={date} onChange={e => setDate(e.target.value)}/>
    </div>
    {error && <p className="product-callout" role="alert">{error}</p>}
    {loading ? <div className="product-skeleton" role="status" aria-label="Loading records"><i/><i/><i/></div> :
      filtered.length ? <div className="product-table-scroll"><table className="product-table"><thead><tr>
        <th><button onClick={() => changeSort("id")}>Claim ID <ArrowDownUp size={13}/></button></th><th>Policyholder</th><th>Language</th>
        <th><button onClick={() => changeSort("risk")}>Risk <ArrowDownUp size={13}/></button></th><th>Status</th>
        <th><button onClick={() => changeSort("date")}>Date <ArrowDownUp size={13}/></button></th><th>Actions</th>
      </tr></thead><tbody>{filtered.map(r => <tr key={r.callId} onClick={() => setSelected(r)}>
        <td>{r.claimId ? <strong>{r.claimId}</strong> : <><span>—</span><small className="product-row-note">Conversation {r.callId}</small></>}</td>
        <td>{r.policyholder ?? "—"}</td><td>{r.language || "—"}</td>
        <td><RiskBadge risk={r.risk}/></td><td>{r.status?.replace(/_/g, " ") ?? "—"}</td><td>{formatDate(r.updatedAt)}</td>
        <td><button className="product-icon" aria-label={"View " + (r.claimId ?? r.callId)} onClick={e => { e.stopPropagation(); setSelected(r); }}><ArrowRight size={16}/></button></td>
      </tr>)}</tbody></table></div> :
      <div className="product-empty"><FileText size={23}/><strong>No matching records</strong><p>{error ? "Check the service connection and try refreshing." : "Records appear here after analysis. Adjust filters if needed."}</p></div>}
    {selected && <CaseDrawer record={selected} supervisor={supervisor} actionsAvailable={reviewActionsAvailable}
      close={close} refresh={refresh}/>}
  </section>;
}
