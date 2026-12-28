import { useState } from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";

const policies = import.meta.glob("../../ml_backend/data/policies/*.md", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const documents = Object.entries(policies).map(([path, content]) => ({
  name: path.split("/").pop()!.replace(/\.md$/, "").replace(/_/g, " "), content,
})).sort((a,b) => a.name.localeCompare(b.name));

export default function KnowledgePage() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const visible = documents.filter(d => (d.name + " " + d.content).toLowerCase().includes(query.toLowerCase()));
  const current = documents.find(d => d.name === selected);
  return <AppLayout><div className="product-heading"><div><p className="product-eyebrow">Reference library</p><h1>Knowledge base</h1>
    <p>Browse policy documents bundled with this application.</p></div></div>
    <div className="product-library"><section className="product-panel"><h2>Policy documents</h2>
      <input className="product-search" aria-label="Search policies" placeholder="Search documents…" value={query} onChange={e => setQuery(e.target.value)}/>
      <div className="product-doc-list">{visible.map(d => <button key={d.name} aria-pressed={selected === d.name} onClick={() => setSelected(d.name)}>
        <BookOpen size={17}/><span>{d.name}</span><ChevronRight size={16}/></button>)}
        {!visible.length && <p>No matching documents.</p>}</div></section>
      <section className="product-panel"><h2>{current?.name ?? "Document reader"}</h2>
        {current ? <pre className="product-document">{current.content}</pre> : <p>Select a policy document to read its contents.</p>}</section>
    </div>
  </AppLayout>;
}
