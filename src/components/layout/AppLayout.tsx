import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AlertCircle, Bell, CheckCircle2, Info, Menu, Moon, Sun, X } from "lucide-react";
import Sidebar from "./Sidebar";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import { useServiceHealth } from "../../hooks/useServiceHealth";
import { navigation } from "../../lib/navigation";

export default function AppLayout({ children }: { children: ReactNode }) {
  const { state, dispatch } = useApp();
  const { agent } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { status } = useServiceHealth();
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const title = navigation.find(n => n.page === state.page)?.label ?? "Workspace";
  const notice = state.notification;
  const Icon = notice?.type === "error" || notice?.type === "warning" ? AlertCircle : notice?.type === "success" ? CheckCircle2 : Info;
  useEffect(() => {
    if (!drawer) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setDrawer(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [drawer]);
  return <div className="product-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <Sidebar open={drawer} close={closeDrawer} health={status}/>
    <div className="product-body">
      <header className="product-header">
        <div className="product-location">
          <button className="product-icon mobile-menu" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={20}/></button>
          <span>Workspace</span><span aria-hidden="true">/</span><strong>{title}</strong>
        </div>
        <div className="product-header-tools">
          <span className="connection-label"><i className={"health-dot " + status}/> API {status}</span>
          <button className="product-icon" onClick={toggleTheme} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>{theme === "dark" ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <details className="product-popover"><summary className="product-icon" aria-label="Notifications"><Bell size={18}/></summary>
            <div className="popover-content"><strong>Notifications</strong><p>{notice?.message ?? "No current notifications."}</p></div>
          </details>
          <span className="product-avatar" title={agent?.name || agent?.email}>{(agent?.name || agent?.email || "A").slice(0, 1).toUpperCase()}</span>
        </div>
      </header>
      <main id="main-content" className="product-page" key={state.page}>{children}</main>
    </div>
    {notice && <div className={"toast toast-" + notice.type} role={notice.type === "error" ? "alert" : "status"}><Icon size={18}/><span>{notice.message}</span>
      <button className="product-icon" aria-label="Dismiss notification" onClick={() => dispatch({ type: "SET_NOTIFICATION", payload: null })}><X size={16}/></button></div>}
  </div>;
}
