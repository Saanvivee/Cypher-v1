import { AudioLines, LayoutDashboard, UsersRound, BarChart3, LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import type { Page } from "../../types";
import ThemeToggle from "../ThemeToggle";

const links = [
  { page: "agent" as Page, label: "Agent console", icon: LayoutDashboard },
  { page: "supervisor" as Page, label: "Review queue", icon: UsersRound },
  { page: "analytics" as Page, label: "Analytics", icon: BarChart3 },
];

export default function Sidebar() {
  const { state, dispatch } = useApp();
  const { agent, signOut } = useAuth();
  const visible = agent && agent.role !== "agent" ? links : links.slice(0, 1);
  const name = agent?.name || agent?.email || "Agent";
  return <aside className={"workspace-sidebar" + (state.sidebarOpen ? "" : " collapsed")}>
    <div className="sidebar-brand">
      <div className="brand"><span className="brand-mark"><AudioLines size={23}/></span><span className="sidebar-label">Cypher</span></div>
      <button className="icon-button sidebar-collapse" aria-label={state.sidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
        onClick={() => dispatch({type: "TOGGLE_SIDEBAR"})}>{state.sidebarOpen ? <PanelLeftClose size={17}/> : <PanelLeftOpen size={17}/>}</button>
    </div>
    <p className="sidebar-caption sidebar-label">Workspace</p>
    <nav className="sidebar-nav" aria-label="Main navigation">
      {visible.map(({page, label, icon: Icon}) => <button key={page} title={label}
        aria-label={label} aria-current={state.page === page ? "page" : undefined}
        disabled={state.isRecording && state.page !== page}
        className={state.page === page ? "nav-item active" : "nav-item"}
        onClick={() => dispatch({type: "SET_PAGE", payload: page})}><Icon size={18}/><span className="sidebar-label">{label}</span></button>)}
    </nav>
    <div className="sidebar-account">
      <ThemeToggle/>
      <div className="sidebar-person"><span className="avatar">{name.slice(0,1).toUpperCase()}</span>
        <div className="sidebar-label"><strong>{name}</strong><small>{agent?.role ?? "agent"}</small></div></div>
      <button className="icon-button" title="Sign out" aria-label="Sign out" disabled={state.isRecording}
        onClick={() => void signOut()}><LogOut size={18}/><span className="sidebar-label">Sign out</span></button>
    </div>
  </aside>;
}
