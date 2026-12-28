import { useState } from "react";
import { AudioLines, Headphones, LogOut, UsersRound, ClipboardCheck, MessageSquare, ListChecks, CheckCircle2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import ThemeToggle from "../components/ThemeToggle";
import MetricCards from "../components/dashboard/MetricCards";
import { PriorityChart } from "../components/dashboard/WorkspaceCharts";

const samples = [
  { id: "DEMO-01", type: "Auto", priority: "High", caller: "Sample caller A",
    transcript: "My car was rear-ended yesterday. I have photos, but I am unsure what to send first.",
    question: "Is everyone safe, and were any injuries reported?" },
  { id: "DEMO-02", type: "Home", priority: "Medium", caller: "Sample caller B",
    transcript: "A pipe leaked overnight and damaged the kitchen floor.",
    question: "When did you first notice the leak?" },
  { id: "DEMO-03", type: "Auto", priority: "Low", caller: "Sample caller C",
    transcript: "I would like to check the status of my repair estimate.",
    question: "Have you received an estimate from the repair shop?" },
  { id: "DEMO-04", type: "Health", priority: "Critical", caller: "Sample caller D",
    transcript: "I need help understanding the next steps after an emergency admission.",
    question: "What support do you need with the immediate next steps?" },
  { id: "DEMO-05", type: "Home", priority: "High", caller: "Sample caller E",
    transcript: "The storm damaged our roof and we need guidance on documenting it.",
    question: "Is the property currently safe to enter?" },
];

export default function DemoWorkspace() {
  const { demoRole, demoSignIn, signOut } = useAuth();
  const [selected, setSelected] = useState(samples[0].id);
  const [draft, setDraft] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reviewed, setReviewed] = useState<string[]>([]);
  const sample = samples.find(s => s.id === selected) ?? samples[0];
  const supervisor = demoRole === "supervisor";
  const switchRole = (role: "agent" | "supervisor") => {
    setDraft(answers[selected] ?? "");
    void demoSignIn(role);
  };
  const selectSample = (id: string) => { setSelected(id); setDraft(answers[id] ?? ""); };
  const reset = () => { setSelected(samples[0].id); setDraft(""); setAnswers({}); setReviewed([]); };

  return <div className="app-shell workspace-shell">
    <aside className="workspace-sidebar demo-sidebar">
      <div className="sidebar-brand"><div className="brand"><span className="brand-mark"><AudioLines size={23}/></span>Cypher</div></div>
      <p className="sidebar-caption">Demo workspace</p>
      <nav className="sidebar-nav" aria-label="Demo role">
        <button className={supervisor ? "nav-item" : "nav-item active"} aria-pressed={!supervisor}
          onClick={() => switchRole("agent")}><Headphones size={18}/> Agent demo</button>
        <button className={supervisor ? "nav-item active" : "nav-item"} aria-pressed={supervisor}
          onClick={() => switchRole("supervisor")}><UsersRound size={18}/> Supervisor demo</button>
      </nav>
      <div className="sidebar-account"><ThemeToggle/>
        <button className="icon-button" onClick={() => void signOut()}><LogOut size={18}/> Exit demo</button></div>
    </aside>
    <main className="app-main"><div className="page-width workspace view-enter" key={demoRole}>
      <div className="page-heading"><div><p className="eyebrow">Interactive demo</p>
        <h1>{supervisor ? "Supervisor review" : "Agent workspace"}</h1>
        <p className="page-description">Fictional sessions. Changes stay in this demo.</p></div>
        <button className="secondary-action compact" onClick={reset}>Reset sample data</button>
      </div>
      <MetricCards metrics={[
        {label: "Sample sessions", value: samples.length, detail: "Fictional queue", icon: ClipboardCheck},
        {label: "Notes saved", value: Object.keys(answers).length, detail: "This demo", icon: MessageSquare},
        {label: "Reviewed", value: reviewed.length, detail: "This demo", icon: CheckCircle2},
        {label: "Awaiting review", value: samples.length - reviewed.length, detail: "Sample sessions", icon: ListChecks},
      ]}/>
      <div className="demo-grid">
        <section className="panel data-panel">
          <div className="panel-heading"><span className="icon-tile"><ClipboardCheck size={19}/></span>
            <div><h2>{supervisor ? "Sample review queue" : "Sample sessions"}</h2><p>Select a session to inspect.</p></div></div>
          <div className="data-list">{samples.map(s => <button key={s.id}
            className={"demo-session" + (selected === s.id ? " selected" : "")}
            aria-pressed={selected === s.id} onClick={() => selectSample(s.id)}>
            <span><strong>{s.type} claim</strong><small>{s.id}{reviewed.includes(s.id) ? " · Reviewed" : ""}</small></span>
            <span className="status-pill">{s.priority}</span>
          </button>)}</div>
        </section>
        <div className="input-column">
          <section className="panel data-panel">
            <div className="panel-heading"><span className="icon-tile"><MessageSquare size={19}/></span>
              <div><h2>Conversation</h2><p>{sample.id} · Fictional example</p></div></div>
            <div className="demo-detail">
              <div className="utterance"><span className="speaker-avatar"><Headphones size={16}/></span>
                <div className="utterance-body"><div className="utterance-meta"><strong>{sample.caller}</strong></div><p>{sample.transcript}</p></div></div>
              <div className="question-card"><div className="question-meta"><span>Follow-up</span></div>
                <p className="question-text">{sample.question}</p>
                {supervisor ? <>
                  <p className="field-help">{answers[sample.id] ? `Recorded answer · ${answers[sample.id]}` : "No answer note saved."}</p>
                  <button className="secondary-action compact" onClick={() => setReviewed(old =>
                    old.includes(sample.id) ? old.filter(id => id !== sample.id) : [...old, sample.id])}>
                    {reviewed.includes(sample.id) ? "Undo review" : "Mark reviewed"}
                  </button>
                </> : <form className="answer-form" onSubmit={e => {
                  e.preventDefault();
                  if (draft.trim()) setAnswers(old => ({ ...old, [sample.id]: draft.trim() }));
                }}>
                  <label>Answer note<textarea className="control" value={draft} onChange={e => setDraft(e.target.value)}
                    placeholder="Record a sample answer" required /></label>
                  <button className="secondary-action compact" disabled={!draft.trim()}>Save note</button>
                  {answers[sample.id] && <p className="field-help" role="status">Saved note · {answers[sample.id]}</p>}
                </form>}
              </div>
            </div>
          </section>
          <PriorityChart items={samples.map(s => ({ urgency_level: s.priority }))}/>
        </div>
      </div>
    </div></main>
  </div>;
}
