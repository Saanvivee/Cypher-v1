import { useEffect, useRef, useState } from "react";
import { MessageSquareText, Send, UserRound, Headset, AudioLines } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useCallSimulator } from "../../hooks/useCallSimulator";

export default function LiveTranscript() {
  const { state } = useApp();
  const { submitUtterance } = useCallSimulator();
  const { transcripts, interimTranscript, isProcessing } = state.activeCall;
  const [draft, setDraft] = useState("");
  const [speaker, setSpeaker] = useState<"caller" | "agent">("caller");
  const [consent, setConsent] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const previousCall = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [transcripts.length, interimTranscript]);
  useEffect(() => {
    const id = state.activeCall.call?.id;
    if (previousCall.current && !id) { setConsent(false); setDraft(""); }
    previousCall.current = id;
  }, [state.activeCall.call?.id]);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || !consent) return;
    const text = draft.trim();
    setDraft("");
    try { await submitUtterance(text, speaker); } catch { setDraft(text); }
  };
  return <section className="panel transcript-panel">
    <div className="panel-heading"><span className="icon-tile"><MessageSquareText size={19}/></span>
      <div><h2>Conversation</h2><p>Live transcript</p></div>
      {isProcessing && <span className="mini-status">Processing</span>}
    </div>
    <div className="transcript-scroll" ref={scroller} aria-live="polite" aria-label="Conversation transcript">
      {!transcripts.length && !interimTranscript && <div className="empty-conversation">
        <div className="wave-illustration" aria-hidden="true">{[18,32,48,28,58,40,22,46,30,16].map((h,i) => <i key={i} style={{height:h, animationDelay: i * 65 + "ms"}}/>)}</div>
        <h3>Ready for a conversation</h3>
        <p>Start the microphone or enter a message below.</p>
      </div>}
      {transcripts.map(t => <article key={t.id} className={"utterance " + t.speaker}>
        <span className="speaker-avatar">{t.speaker === "caller" ? <UserRound size={16}/> : <Headset size={16}/>}</span>
        <div className="utterance-body"><div className="utterance-meta"><strong>{t.speaker === "caller" ? "Caller" : "Agent"}</strong>
          <time>{new Date(t.timestamp).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"})}</time></div>
          <p>{t.text}</p></div>
      </article>)}
      {interimTranscript && <div className="interim"><AudioLines size={15}/> {interimTranscript}</div>}
    </div>
    <form className="composer" onSubmit={send}>
      <div className="composer-head"><label htmlFor="manual-speaker">Message speaker</label>
        <select id="manual-speaker" value={speaker} onChange={e => setSpeaker(e.target.value as "caller" | "agent")} className="control small-control">
          <option value="caller">Caller</option><option value="agent">Agent</option>
        </select>
      </div>
      <div className="compose-input"><textarea value={draft} onChange={e => setDraft(e.target.value)} placeholder="Type a message…" aria-label="Message text" rows={2}/>
        <button type="submit" className="send-button" disabled={!draft.trim() || !consent || isProcessing} aria-label="Add message"><Send size={17}/></button></div>
      <label className="consent-check subtle"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/> Permission to analyze this text</label>
    </form>
  </section>;
}
