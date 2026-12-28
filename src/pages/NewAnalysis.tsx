import { useRef, useState, type FormEvent } from "react";
import { AudioLines, FileText, Loader2, UploadCloud } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import AnalysisResult from "../components/product/AnalysisResult";
import { useServiceHealth } from "../hooks/useServiceHealth";
import { useAuth } from "../context/AuthContext";
import { useApp } from "../context/AppContext";
import { analyzeCallAudio, analyzeCallSegment, recordCallConsent, type MLSegmentResponse } from "../lib/mlApi";

const languages = [["auto", "Auto detect"], ["en", "English"], ["hi", "Hindi"], ["ta", "Tamil"], ["te", "Telugu"],
  ["bn", "Bengali"], ["mr", "Marathi"], ["kn", "Kannada"], ["gu", "Gujarati"]];

export default function NewAnalysis() {
  const { agent } = useAuth();
  const { dispatch, notify } = useApp();
  const { health, status } = useServiceHealth();
  const [reference, setReference] = useState("");
  const [language, setLanguage] = useState("auto");
  const [mode, setMode] = useState<"audio" | "text">("audio");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [consent, setConsent] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ data: MLSegmentResponse; timestamp: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const constraints = health?.audio_constraints;
  const audioAvailable = Boolean(constraints && health?.backends?.stt &&
    !["mock", "unavailable"].includes(health.backends.stt));
  const selectFile = (next?: File) => {
    if (!next) return;
    if (!next.name.toLowerCase().endsWith(".wav")) { setError("Choose a PCM WAV file."); return; }
    if (constraints && next.size > constraints.max_bytes) { setError("The file exceeds the service upload limit."); return; }
    setFile(next); setError("");
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!agent || !consent || busy || (mode === "audio" && !audioAvailable)) return;
    if (mode === "audio" ? !file : !text.trim()) { setError("Provide audio or a transcript before analyzing."); return; }
    if (reference && !/^[a-zA-Z0-9_-]{1,80}$/.test(reference)) { setError("Use up to 80 letters, numbers, hyphens or underscores for the reference."); return; }
    setBusy(true); setError("");
    dispatch({ type: "SET_PROCESSING", payload: true });
    const callId = reference.trim() || crypto.randomUUID();
    const callerId = "intake-" + callId;
    try {
      setStage("Recording consent");
      await recordCallConsent({ call_id: callId, caller_id: callerId, granted: true, language: language === "auto" ? "und" : language, recorded_by: agent.id });
      setStage(mode === "audio" ? "Sending audio and waiting for analysis" : "Sending transcript and waiting for analysis");
      const data = mode === "audio" && file
        ? await analyzeCallAudio({ audio: file, call_id: callId, agent_id: agent.id, caller_id: callerId,
          language_hint: language === "auto" ? undefined : language, speaker: "caller" })
        : await analyzeCallSegment({ call_id: callId, text: text.trim(), speaker: "caller", agent_id: agent.id, caller_id: callerId });
      if (data.claim) dispatch({ type: "UPSERT_AGENT_CLAIM", payload: data.claim });
      if (!data.transcript_text?.trim()) {
        setError("The service returned no transcript. A conversation record may have been created. Check the speech service before retrying.");
        return;
      }
      setResult({ data, timestamp: new Date().toISOString() });
      notify("Analysis returned successfully.", "success");
    } catch {
      setError("Analysis could not be completed. Check the service connection, consent and input format before retrying.");
      notify("Analysis failed.", "error");
    } finally { setBusy(false); setStage(""); dispatch({ type: "SET_PROCESSING", payload: false }); }
  };
  if (result) return <AppLayout><AnalysisResult result={result.data} timestamp={result.timestamp}/>
    <section className="product-panel"><h2>Human review</h2><p>Inspect the recorded context before making a claim decision.</p>
      <div className="product-actions product-result-actions">
        <button className="product-secondary" onClick={() => dispatch({ type: "SET_PAGE", payload: "claims" })}>View claim records</button>
        <button className="product-primary" onClick={() => { setResult(null); setReference(""); setFile(null); setText(""); setConsent(false); }}>Start another analysis</button>
      </div></section></AppLayout>;
  return <AppLayout>
    <div className="product-heading"><div><p className="product-eyebrow">Conversation intelligence</p><h1>New analysis</h1>
      <p>Submit a caller recording or transcript for a human-review assessment.</p></div></div>
    <form className="product-form" onSubmit={e => void submit(e)}>
      <section className="product-panel"><div className="product-panel-heading"><div><h2>Conversation details</h2><p>Use a non-personal reference to identify this session.</p></div></div>
        <div className="product-fields"><label>Claim reference <span>Optional</span><input value={reference} maxLength={80} onChange={e => setReference(e.target.value.trim())} placeholder="e.g. claim_1042" disabled={busy}/></label>
          <label>Language<select value={language} onChange={e => setLanguage(e.target.value)} disabled={busy}>{languages.map(([v,label]) => <option key={v} value={v}>{label}</option>)}</select></label></div>
        <p className="product-muted">Use a unique reference for each conversation. The service generates the claim ID and detects transcript language.</p>
      </section>
      <section className="product-panel"><div className="product-panel-heading"><div><h2>Conversation input</h2><p>Choose one input method.</p></div></div>
        <div className="product-segment" role="group" aria-label="Input method">
          <button type="button" aria-pressed={mode === "audio"} disabled={busy} onClick={() => { setMode("audio"); setError(""); }}><AudioLines size={16}/> Audio file</button>
          <button type="button" aria-pressed={mode === "text"} disabled={busy} onClick={() => { setMode("text"); setError(""); }}><FileText size={16}/> Transcript</button>
        </div>
        {mode === "audio" ? <>
          <input ref={input} type="file" accept=".wav,audio/wav,audio/x-wav" hidden onChange={e => { selectFile(e.target.files?.[0]); e.target.value = ""; }}/>
          <button type="button" className={"product-drop" + (dragging ? " dragging" : "")} disabled={busy}
            onClick={() => input.current?.click()} onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); if (!busy) selectFile(e.dataTransfer.files[0]); }}>
            <UploadCloud size={25}/><strong>{file ? file.name : "Choose a file or drop it here"}</strong>
            <span>{constraints ? constraints.formats.join(", ") + " · Up to " + constraints.max_seconds + " s / " + Math.round(constraints.max_bytes / 1048576) + " MB" : "Service limits unavailable. Connect the API to retrieve them."}</span>
          </button>
        </> : <label className="product-text-label">Caller transcript<textarea rows={7} value={text} onChange={e => setText(e.target.value)} disabled={busy} placeholder="Enter the caller's conversation…"/></label>}
        {mode === "audio" && !audioAvailable && <p className="product-muted">Audio transcription requires a connected speech backend and published upload limits. Use a transcript while it is unavailable.</p>}
        <label className="product-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} disabled={busy}/>
          <span>I confirm the caller has consented to transcription and analysis for claim intake and human review.</span></label>
        {error && <p className="product-callout" role="alert">{error}</p>}
        {status !== "online" && <p className="product-muted">The analysis service must be connected before submitting.</p>}
        <div className="product-form-footer"><button className="product-primary" type="submit" disabled={busy || !consent || status !== "online" || (mode === "audio" ? !file || !audioAvailable : !text.trim())}>
          {busy && <Loader2 size={17} className="spin"/>}{busy ? "Analyzing…" : "Analyze conversation"}</button>
          {busy && <span role="status">{stage}</span>}</div>
      </section>
    </form>
  </AppLayout>;
}
