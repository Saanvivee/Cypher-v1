import { useEffect, useRef, useState } from "react";
import { MessageSquare, User, Headphones, Loader2, Send, Radio } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useCallSimulator } from "../../hooks/useCallSimulator";

function SentimentDot({ score }: { score: number }) {
  const color = score > 0.15 ? "bg-emerald-400" : score < -0.15 ? "bg-red-400" : "bg-slate-500";
  return <span className={`inline-block w-1.5 h-1.5 rounded-full ${color} shrink-0`} />;
}

export default function LiveTranscript() {
  const { state } = useApp();
  const { submitUtterance } = useCallSimulator();
  const { transcripts, interimTranscript, isProcessing, analysisEngine } = state.activeCall;
  const endRef = useRef<HTMLDivElement>(null);

  const [draft, setDraft] = useState("");
  const [speaker, setSpeaker] = useState<"caller" | "agent">("caller");

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [transcripts.length, interimTranscript]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean) return;
    setDraft("");
    await submitUtterance(clean, speaker);
  };

  const engineLabel =
    analysisEngine === "ml_api"
      ? "Python ML API"
      : analysisEngine === "supabase_edge"
      ? "Supabase Edge"
      : analysisEngine === "browser_dsp"
      ? "Browser DSP"
      : null;

  return (
    <div className="flex flex-col h-full bg-[#091122]">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-cyan-400" />
          <span className="text-white text-sm font-semibold">Live Transcript</span>
          {isProcessing && (
            <div className="flex items-center gap-1.5 text-xs text-cyan-400">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>Analyzing...</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {engineLabel && (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              {engineLabel}
            </span>
          )}
          <span className="text-slate-500 text-xs">{transcripts.length} lines</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 scrollbar-thin">
        {transcripts.length === 0 && !interimTranscript ? (
          <div className="flex flex-col items-center justify-center h-full text-center py-12">
            <MessageSquare className="w-10 h-10 text-slate-700 mb-3" />
            <p className="text-slate-400 text-sm font-medium">No transcript yet</p>
            <p className="text-slate-500 text-xs mt-1 max-w-xs">
              Speak using Record Mic, run a simulated call, or type a caller message below to analyze stress and generate RAG questions.
            </p>
          </div>
        ) : (
          transcripts.map(t => {
            const isAgent = t.speaker === "agent";
            return (
              <div
                key={t.id}
                className={`flex gap-2.5 animate-fade-in ${isAgent ? "flex-row-reverse" : "flex-row"}`}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                    isAgent ? "bg-blue-600" : "bg-slate-700"
                  }`}
                >
                  {isAgent ? (
                    <Headphones className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <User className="w-3.5 h-3.5 text-slate-200" />
                  )}
                </div>

                <div className={`flex flex-col gap-1 max-w-[78%] ${isAgent ? "items-end" : "items-start"}`}>
                  <div className={`flex items-center gap-1.5 ${isAgent ? "flex-row-reverse" : "flex-row"}`}>
                    <span className={`text-xs font-medium ${isAgent ? "text-cyan-400" : "text-slate-300"}`}>
                      {isAgent ? "Agent" : "Caller"}
                    </span>
                    <SentimentDot score={t.sentiment_score} />
                    <span className="text-slate-500 text-[11px]">
                      {new Date(t.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                  </div>

                  <div
                    className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      isAgent
                        ? "bg-blue-600/20 border border-blue-500/30 text-slate-100 rounded-tr-sm"
                        : "bg-slate-800/90 border border-slate-700/60 text-slate-200 rounded-tl-sm"
                    }`}
                  >
                    {t.text}
                  </div>

                  {t.keywords.length > 0 && (
                    <div className={`flex flex-wrap gap-1 ${isAgent ? "justify-end" : "justify-start"}`}>
                      {t.keywords.slice(0, 4).map(kw => (
                        <span
                          key={kw}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-slate-400 border border-slate-700/60"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {interimTranscript && (
          <div className="flex gap-2.5 animate-fade-in">
            <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-cyan-600/30 border border-cyan-500/40">
              <Radio className="w-3.5 h-3.5 text-cyan-300 animate-pulse" />
            </div>
            <div className="max-w-[78%]">
              <p className="text-[11px] text-cyan-400 mb-1">Listening (live draft)...</p>
              <div className="rounded-2xl rounded-tl-sm px-3.5 py-2 text-sm text-cyan-100/90 bg-cyan-500/10 border border-cyan-500/30 italic">
                {interimTranscript}
              </div>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      <form onSubmit={handleSend} className="p-3 border-t border-slate-800 bg-slate-900/60 shrink-0">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-950 border border-slate-700/80 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setSpeaker("caller")}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                speaker === "caller" ? "bg-slate-700 text-white" : "text-slate-500 hover:text-slate-300"
              }`}
            >
              Caller
            </button>
            <button
              type="button"
              onClick={() => setSpeaker("agent")}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                speaker === "agent" ? "bg-blue-600 text-white" : "text-slate-500 hover:text-slate-300"
              }`}
            >
              Agent
            </button>
          </div>
          <input
            type="text"
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder="Type utterance (English or Hindi, e.g. My car crashed, urgent help!)..."
            className="flex-1 bg-slate-950 border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-cyan-500/60"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isProcessing}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Analyze</span>
          </button>
        </div>
      </form>
    </div>
  );
}
