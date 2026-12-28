import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const server = await createServer({
  server: { middlewareMode: true }, appType: "custom",
  optimizeDeps: { noDiscovery: true, include: [] },
});
after(() => server.close());
const { pageFromLocation } = await server.ssrLoadModule("/src/lib/navigation.ts");
const { default: AnalysisResult } = await server.ssrLoadModule("/src/components/product/AnalysisResult.tsx");
const { default: RecordsTable } = await server.ssrLoadModule("/src/components/product/RecordsTable.tsx");

test("workspace routes enforce supervisor access", () => {
  assert.equal(pageFromLocation("#/overview", "agent"), "overview");
  assert.equal(pageFromLocation("#/supervisor", "agent"), null);
  assert.equal(pageFromLocation("#/analytics", undefined), null);
  assert.equal(pageFromLocation("#/supervisor", "supervisor"), "supervisor");
  assert.equal(pageFromLocation("#/settings", "admin"), "settings");
  assert.equal(pageFromLocation("#/unknown", "admin"), null);
});

test("empty records do not invent a case", () => {
  const html = renderToStaticMarkup(createElement(RecordsTable, {
    records: [], supervisor: false, loading: false, error: "", refresh: async () => {},
  }));
  assert.match(html, /No matching records/);
});

test("analysis identifies fallback backends and omits model confidence", () => {
  const result = {
    call_id: "test", transcript_text: "A sample transcript", acoustic: null,
    nlp: { detected_language: "en", sentiment_label: "neutral", confidence: 0.8, urgency_indicators: [] },
    stress: { score: 12, emotion_label: "neutral", model_backends: { speech: "not_provided", text: "lexicon_fallback", fusion: "late_fusion" } },
    scoring: { urgency_level: "low", priority_score: 12, escalate: false, agent_guidance: [] },
  };
  const html = renderToStaticMarkup(createElement(AnalysisResult, { result, timestamp: "2026-01-01T00:00:00Z" }));
  assert.match(html, /lexicon_fallback/);
  assert.match(html, /Human review is required/);
  assert.doesNotMatch(html, /Text model confidence/);
  assert.match(html, /Acoustic indicators are unavailable/);
});
