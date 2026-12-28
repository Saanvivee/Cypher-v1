import { useState } from "react";
import { AudioLines, Headphones, LogOut, UsersRound, ClipboardCheck, MessageSquare } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import ThemeToggle from "../components/ThemeToggle";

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
];

export default function DemoWorkspace() {
  const { demoRole, demoSignIn, signOut } = useAuth();
  const [selected, setSelected] = useState(samples[0].id);
  const [draft, setDraft] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [reviewed, setReviewed] = useState<string[]>([]);
  const sample = samples.find(s => s.id === selected) ?? samples[0];
  const supervisor = demoRole === "supervisor";

  const selectSample = (id: string) => {
    setSelected(id);
    setDraft(answers[id] ?? "");
  };

  return <div className="app-shell">
    <header className="app-topbar"><div className="topbar-inner">
      <div className="brand"><span className="brand-mark"><AudioLines size={23}/></span>Cypher</div>
      <div className="account-area"><ThemeToggle/>
        <button className="secondary-action compact" onClick={() => void signOut()}><LogOut size={16}/> Exit demo</button>
      </div>
    </div></header>
    <main className="page-width workspace">
      <div className="page-heading"><div><p className="eyebrow">Interactive demo</p>
        <h1>{supervisor ? "Supervisor review" : "Agent workspace"}</h1>
        <p className="page-description">Sample data only. Changes stay in this demo session.</p></div>
      </div>
      <div className="workspace-tabs" role="group" aria-label="Demo role">
        <button className={supervisor ? "tab" : "tab active"} aria-pressed={!supervisor}
          onClick={() => void demoSignIn("agent")}><Headphones size={16}/> Agent demo</button>
        <button className={supervisor ? "tab active" : "tab"} aria-pressed={supervisor}
          onClick={() => void demoSignIn("supervisor")}><UsersRound size={16}/> Supervisor demo</button>
      </div>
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
        <section className="panel data-panel">
          <div className="panel-heading"><span className="icon-tile"><MessageSquare size={19}/></span>
            <div><h2>Conversation</h2><p>{sample.id} · Fictional example</p></div></div>
          <div className="demo-detail">
            <div className="utterance"><span className="speaker-avatar"><Headphones size={16}/></span>
              <div className="utterance-body"><div className="utterance-meta"><strong>{sample.caller}</strong></div><p>{sample.transcript}</p></div></div>
            <div className="question-card"><div className="question-meta"><span>Follow-up</span></div>
              <p className="question-text">{sample.question}</p>
              {supervisor ? <>
                {answers[sample.id] && <p className="field-help">Recorded answer · {answers[sample.id]}</p>}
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
      </div>
    </main>
  </div>;
}
