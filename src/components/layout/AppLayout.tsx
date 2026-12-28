import type { ReactNode } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import Sidebar from "./Sidebar";
import { useApp } from "../../context/AppContext";

export default function AppLayout({ children }: { children: ReactNode }) {
  const { state, dispatch } = useApp();
  const notice = state.notification;
  const Icon = notice?.type === "error" || notice?.type === "warning" ? AlertCircle : notice?.type === "success" ? CheckCircle2 : Info;
  return <div className="app-shell workspace-shell">
    <Sidebar/>
    <main className="app-main">{children}</main>
    {notice && <div className={"toast toast-" + notice.type} role="status"><Icon size={18}/><span>{notice.message}</span>
      <button className="icon-button" aria-label="Dismiss notification" onClick={() => dispatch({type: "SET_NOTIFICATION", payload: null})}><X size={16}/></button></div>}
  </div>;
}
