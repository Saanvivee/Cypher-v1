import type { ReactNode } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import Sidebar from "./Sidebar";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import ThemeToggle from "../ThemeToggle";

export default function AppLayout({ children }: { children: ReactNode }) {
  const { state, dispatch } = useApp();
  const { agent } = useAuth();
  const title = state.page === "supervisor" ? "Supervisor view" : state.page === "analytics" ? "Analytics" : "Agent console";
  const notice = state.notification;
  const Icon = notice?.type === "error" || notice?.type === "warning" ? AlertCircle : notice?.type === "success" ? CheckCircle2 : Info;
  return <div className="app-shell workspace-shell">
    <Sidebar/>
    <div className="workspace-body">
      <header className="workspace-topbar"><div className="topbar-location"><span>Workspace</span><span aria-hidden="true">/</span><strong>{title}</strong></div>
        <div className="topbar-tools"><ThemeToggle/><span className="topbar-role">{agent?.role ?? "agent"}</span></div>
      </header>
      <main className="app-main">{children}</main>
    </div>
    {notice && <div className={"toast toast-" + notice.type} role="status"><Icon size={18}/><span>{notice.message}</span>
      <button className="icon-button" aria-label="Dismiss notification" onClick={() => dispatch({type: "SET_NOTIFICATION", payload: null})}><X size={16}/></button></div>}
  </div>;
}
