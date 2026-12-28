import { useState } from "react";
import { ListChecks, ChevronDown, CheckCircle2, BookOpen } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import { isMLBackendConfigured, saveQuestionAnswer } from "../../lib/mlApi";
import type { SuggestedQuestion } from "../../types";

const files = import.meta.glob("../../../ml_backend/data/policies/*.md", {query:"?raw", import:"default", eager:true}) as Record<string,string>;
function reference(q: SuggestedQuestion) {
  const source = q.policy_source?.split(/[ —–:]/)[0];
  const file = Object.entries(files).find(([path]) => source && path.endsWith("/" + source));
  if (!file) return "";
  const sections = file[1].split(/(?=^## )/m).slice(1);
  const words = (q.question.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(w => !["what","when","have","your","could","with","share"].includes(w));
  return sections.sort((a,b) => words.filter(w => b.toLowerCase().includes(w)).length - words.filter(w => a.toLowerCase().includes(w)).length)[0] ?? "";
}

export default function SuggestedQuestions() {
  const { state, dispatch, notify } = useApp();
  const { agent } = useAuth();
  const { questions, call } = state.activeCall;
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string,string>>({});
  const [responses, setResponses] = useState<Record<string,string>>({});
  const pending = questions.filter(q => !q.is_answered);
  const save = async (q: SuggestedQuestion) => {
    const note = (notes[q.id] ?? "").trim(), response = (responses[q.id] ?? "").trim();
    if (!note && !response) { notify("Add an answer or response first.", "info"); return; }
    dispatch({type:"MARK_QUESTION_ANSWERED", payload:{id:q.id, answer_note:note, agent_response:response}});
    setOpen(null);
    if (isMLBackendConfigured() && call) {
      try { await saveQuestionAnswer({call_id:call.id, question_id:q.id, answer_note:note, agent_response:response, agent_id:agent?.id}); }
      catch { notify("Saved locally. The service could not sync this answer.", "warning"); return; }
    }
    notify("Answer saved.", "success");
  };
  return <section className="panel questions-panel">
    <div className="panel-heading"><span className="icon-tile"><ListChecks size={19}/></span><div><h2>Key questions</h2><p>Suggested follow-ups</p></div>
      {pending.length > 0 && <span className="mini-status">{pending.length} open</span>}</div>
    <div className="questions-list">
      {!questions.length && <div className="simple-empty"><ListChecks size={26}/><h3>No questions yet</h3><p>Suggestions appear as the conversation develops.</p></div>}
      {pending.map((q,i) => <article className="question-card" key={q.id}>
        <div className="question-meta"><span>Q{String(i+1).padStart(2,"0")}</span><span>{q.category.replace("_"," ")}</span></div>
        <p className="question-text">{q.question}</p>
        <button className="text-action" aria-expanded={open === q.id} onClick={() => setOpen(open === q.id ? null : q.id)}>
          Add answer <ChevronDown size={14} className={open === q.id ? "rotate" : ""}/></button>
        {open === q.id && <div className="answer-form">
          <label>Caller answer<textarea className="control" rows={2} value={notes[q.id] ?? ""} onChange={e => setNotes(v => ({...v,[q.id]:e.target.value}))}/></label>
          <label>Agent response<textarea className="control" rows={2} value={responses[q.id] ?? ""} onChange={e => setResponses(v => ({...v,[q.id]:e.target.value}))}/></label>
          {reference(q) && <details className="reference"><summary><BookOpen size={14}/> Demo handbook reference</summary><p>{reference(q)}</p></details>}
          <button className="primary-action compact" onClick={() => void save(q)}>Save answer</button>
        </div>}
      </article>)}
      {questions.filter(q => q.is_answered).map(q => <article className="question-card answered" key={q.id}>
        <div className="question-meta"><CheckCircle2 size={14}/> Saved</div><p className="question-text">{q.question}</p>
        {q.answer_note && <p className="field-help">Caller · {q.answer_note}</p>}
        {q.agent_response && <p className="field-help">Agent · {q.agent_response}</p>}
      </article>)}
    </div>
  </section>;
}
