import { useState } from "react";
import { Phone, PhoneOff, Pause, Play, Volume2, VolumeX, UserPlus, Clock } from "lucide-react";
import { useCallSimulator } from "../../hooks/useCallSimulator";
import { useApp } from "../../context/AppContext";
import { formatDuration } from "../../lib/mockData";

export default function CallControls() {
  const { startCall, endCall } = useCallSimulator();
  const { state, notify } = useApp();
  const { call } = state.activeCall;
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);

  return (
    <div className="flex items-center gap-2.5 flex-wrap">
      {!call ? (
        <button
          onClick={startCall}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs sm:text-sm transition-all shadow-lg shadow-emerald-600/25"
        >
          <Phone className="w-4 h-4" />
          Simulate Incoming Call
        </button>
      ) : (
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/70">
            <span className="relative flex h-2 w-2">
              <span className={`${held ? "" : "animate-ping"} absolute inline-flex h-full w-full rounded-full ${held ? "bg-amber-400" : "bg-emerald-400"} opacity-75`} />
              <span className={`relative inline-flex rounded-full h-2 w-2 ${held ? "bg-amber-500" : "bg-emerald-500"}`} />
            </span>
            <span className="text-white text-xs font-medium truncate max-w-[140px]">{call.caller_name}</span>
            <span className="text-slate-600 text-xs">·</span>
            <span className="text-slate-400 text-xs font-mono flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {formatDuration(call.duration_seconds)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              notify(next ? "Audio muted locally" : "Audio unmuted", "info");
            }}
            title={muted ? "Unmute" : "Mute"}
            className={`flex items-center justify-center p-2 rounded-xl border text-xs transition-all ${
              muted
                ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                : "bg-slate-900 hover:bg-slate-800 border-slate-700/70 text-slate-300 hover:text-white"
            }`}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !held;
              setHeld(next);
              notify(next ? "Call placed on hold" : "Call resumed", "info");
            }}
            title={held ? "Resume" : "Hold"}
            className={`flex items-center justify-center p-2 rounded-xl border text-xs transition-all ${
              held
                ? "bg-amber-500/20 border-amber-500/40 text-amber-300"
                : "bg-slate-900 hover:bg-slate-800 border-slate-700/70 text-slate-300 hover:text-white"
            }`}
          >
            {held ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => notify("Flagged for human supervisor warm transfer (human review only)", "warning")}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/70 text-slate-300 hover:text-white text-xs font-medium transition-all"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Escalate</span>
          </button>

          <button
            type="button"
            onClick={endCall}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-xs transition-all shadow-lg shadow-red-600/25"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            End Call
          </button>
        </div>
      )}
    </div>
  );
}
