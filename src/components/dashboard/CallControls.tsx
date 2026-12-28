import { Clock, Square } from "lucide-react";
import { useCallSimulator } from "../../hooks/useCallSimulator";
import { useApp } from "../../context/AppContext";
import { formatDuration } from "../../lib/mockData";

export default function CallControls() {
  const { endCall } = useCallSimulator();
  const { state } = useApp();
  const call = state.activeCall.call;
  if (!call) return <span className="status-pill"><span className="status-dot muted"/> Ready</span>;
  return <div className="session-controls">
    <span className="status-pill"><span className="status-dot"/> Session active</span>
    <span className="session-time"><Clock size={15}/>{formatDuration(call.duration_seconds)}</span>
    <button className="secondary-action compact" disabled={state.isRecording || state.activeCall.isProcessing}
      onClick={() => void endCall()} title={state.isRecording ? "Stop recording first" : "End session"}><Square size={14}/> End session</button>
  </div>;
}
