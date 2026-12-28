import { FileText, MessageSquareText } from "lucide-react";
import type { AgentClaimRecord } from "../../lib/mlApi";

export default function CallContext({ call }: { call: AgentClaimRecord }) {
  return <div className="call-context">
    <dl className="context-facts">
      <div><dt>Claim type</dt><dd>{call.claim_type || "Unknown"}</dd></div>
      <div><dt>Status</dt><dd>{call.status?.replace(/_/g, " ") || "Unknown"}</dd></div>
      <div><dt>Priority score</dt><dd>{Math.round(call.priority_score)} / 100</dd></div>
      <div><dt>Voice estimate</dt><dd>{Math.round(call.stress_score)} / 100</dd></div>
      <div><dt>Language</dt><dd>{call.language || "Unknown"}</dd></div>
      <div><dt>Updated</dt><dd>{new Date(call.updated_at).toLocaleString()}</dd></div>
    </dl>
    <section><h3><FileText size={16}/> Recorded context</h3>
      <p className="context-summary">{call.summary || "No conversation excerpt was recorded for this call."}</p>
    </section>
    {!!call.transcript_excerpt?.length && <details className="context-transcript">
      <summary>View recorded transcript ({call.transcript_excerpt.length} turns)</summary>
      <p className="field-help">Available redacted turns, up to the most recent 100.</p>
      <div className="context-notes">{call.transcript_excerpt.map((line, index) => <article key={index}>
        <p>{line}</p>
      </article>)}</div>
    </details>}
    <section><h3><MessageSquareText size={16}/> Follow-up questions</h3>
      {call.qa_notes?.length ? <div className="context-notes">{call.qa_notes.map(n => <article key={n.id}>
        <strong>{n.question}</strong><small>{n.is_answered ? "Answered" : "Open"}</small>
        {n.answer_note && <p>Caller · {n.answer_note}</p>}{n.agent_response && <p>Agent · {n.agent_response}</p>}
      </article>)}</div> : <p className="field-help">No follow-up questions were recorded.</p>}
    </section>
    <p className="field-help">Voice estimates are for human review and can be affected by recording conditions.</p>
  </div>;
}
