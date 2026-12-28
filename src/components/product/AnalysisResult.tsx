import { Download, ShieldAlert } from "lucide-react";
import type { MLSegmentResponse } from "../../lib/mlApi";
import { RiskBadge } from "./RecordsTable";
import { formatDate } from "../../lib/presentation";

export default function AnalysisResult({ result, timestamp }: { result: MLSegmentResponse; timestamp: string }) {
  const backends = result.stress.model_backends;
  const exportReport = () => {
    const report = { analyzed_at: timestamp, disclaimer: "AI estimates are uncertain and require human review.", analysis: result };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "cypher-analysis-" + result.call_id.replace(/[^a-zA-Z0-9_-]/g, "_") + ".json";
    link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="product-result">
    <div className="product-heading"><div><p className="product-eyebrow">Analysis complete</p><h1>{result.claim?.claim_id ?? result.call_id}</h1>
      <p>Analyzed {formatDate(timestamp)} · Conversation {result.call_id}</p></div>
      <button className="product-secondary" onClick={exportReport}><Download size={16}/> Export report</button></div>
    <div className="product-callout"><ShieldAlert size={20}/><span>AI estimates are uncertain and may be affected by language, recording quality and context. Human review is required before any claim decision.</span></div>
    <div className="product-result-grid">
      <section className="product-panel"><h2>Overall assessment</h2><RiskBadge risk={result.scoring.urgency_level}/>
        <dl className="product-facts"><div><dt>Priority score</dt><dd>{Math.round(result.scoring.priority_score)} / 100</dd></div>
          <div><dt>Review recommendation</dt><dd>{result.scoring.escalate ? "Escalation suggested" : "Human review"}</dd></div></dl>
        {result.scoring.escalation_reason && <p>{result.scoring.escalation_reason}</p>}
      </section>
      <section className="product-panel"><h2>Analysis sources</h2><dl className="product-facts">
        <div><dt>Speech · HuBERT</dt><dd>{backends?.speech ?? "Not reported"}</dd></div>
        <div><dt>Text · XLM-RoBERTa</dt><dd>{backends?.text ?? "Not reported"}</dd></div>
        <div><dt>Fusion backend</dt><dd>{backends?.fusion ?? "Not reported"}</dd></div>
        <div><dt>Text estimate</dt><dd>{result.nlp.sentiment_label}</dd></div>
        {result.stt && <div><dt>Transcription</dt><dd>{result.stt.backend}</dd></div>}
      </dl></section>
      <section className="product-panel"><h2>Speech emotion estimate</h2>
        {result.model_predictions?.speech ? <dl className="product-facts">
          <div><dt>Estimated label</dt><dd>{result.model_predictions.speech.label}</dd></div>
          <div><dt>Backend</dt><dd>{result.model_predictions.speech.backend}</dd></div>
          {result.model_predictions.speech.backend === "hubert_torch" && Number.isFinite(result.model_predictions.speech.confidence) &&
            <div><dt>Model confidence</dt><dd>{Math.round(result.model_predictions.speech.confidence * 100)}%</dd></div>}
        </dl> : <p>No speech prediction was returned.</p>}
      </section>
      <section className="product-panel"><h2>Text emotion estimate</h2>
        {result.model_predictions?.text ? <dl className="product-facts">
          <div><dt>Estimated label</dt><dd>{result.model_predictions.text.label}</dd></div>
          <div><dt>Backend</dt><dd>{result.model_predictions.text.backend}</dd></div>
          {result.model_predictions.text.backend === "roberta_torch" && Number.isFinite(result.model_predictions.text.confidence) &&
            <div><dt>Model confidence</dt><dd>{Math.round(result.model_predictions.text.confidence * 100)}%</dd></div>}
        </dl> : <p>Individual text predictions were not returned.</p>}
      </section>
      <section className="product-panel"><h2>Multimodal fusion</h2><dl className="product-facts">
        <div><dt>Backend</dt><dd>{backends?.fusion ?? "Not reported"}</dd></div>
        <div><dt>Estimated label</dt><dd>{result.stress.emotion_label}</dd></div>
        <div><dt>Fused stress estimate</dt><dd>{Math.round(result.stress.score)} / 100</dd></div>
        {backends?.speech === "hubert_torch" && backends?.text === "roberta_torch" && Number.isFinite(result.stress.confidence) &&
          <div><dt>Fused estimate confidence</dt><dd>{Math.round(result.stress.confidence * 100)}%</dd></div>}
      </dl></section>
      <section className="product-panel"><h2>Acoustic indicators</h2>{result.acoustic ? <dl className="product-facts">
        <div><dt>Duration</dt><dd>{result.acoustic.duration_seconds.toFixed(1)} s</dd></div>
        <div><dt>Estimated pitch</dt><dd>{result.acoustic.pitch_mean_hz.toFixed(1)} Hz</dd></div>
        <div><dt>Background noise</dt><dd>{result.acoustic.ambient_noise_level}</dd></div>
        <div><dt>Signal-to-noise ratio</dt><dd>{result.acoustic.snr_db.toFixed(1)} dB</dd></div>
      </dl> : <p>Audio was not supplied. Acoustic indicators are unavailable.</p>}</section>
      <section className="product-panel"><h2>Risk indicators</h2><p>Indicators identified from the supplied conversation.</p>
        {result.nlp.urgency_indicators.length ? <ul>{result.nlp.urgency_indicators.map((v,i) => <li key={i}>{v}</li>)}</ul> : <p>No urgency indicators returned.</p>}
        <h3>Recommended next steps</h3>{result.scoring.agent_guidance.length ? <ul>{result.scoring.agent_guidance.map((v,i) => <li key={i}>{v}</li>)}</ul> : <p>No guidance returned.</p>}
      </section>
    </div>
    <section className="product-panel"><h2>Transcript</h2><p>Language · {result.nlp.detected_language || "Not reported"}</p>
      {result.stt?.segments?.length ? <div className="product-segments">{result.stt.segments.map((s,i) =>
        <div key={i}><time>{s.start.toFixed(1)}–{s.end.toFixed(1)}s</time><span>{s.text}</span></div>)}</div> :
        <><p className="product-transcript">{result.transcript_text || "No transcript returned."}</p>
        <p className="product-muted">Segment timestamps were not returned for this analysis.</p></>}
    </section>
  </div>;
}
