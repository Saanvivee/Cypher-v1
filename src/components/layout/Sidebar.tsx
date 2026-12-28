import { AudioLines, LayoutDashboard, UsersRound, BarChart3, LogOut } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import type { Page } from "../../types";
import ThemeToggle from "../ThemeToggle";

const links = [
  { page: "agent" as Page, label: "Workspace", icon: LayoutDashboard },
  { page: "supervisor" as Page, label: "Review queue", icon: UsersRound },
  { page: "analytics" as Page, label: "Overview", icon: BarChart3 },
];

export default function Sidebar() {
  const { state, dispatch } = useApp();
  const { agent, signOut } = useAuth();
  const visible = agent && agent.role !== "agent" ? links : links.slice(0, 1);
  const name = agent?.name || agent?.email || "Agent";
  return <header className="app-topbar">
    <div className="topbar-inner">
      <div className="brand"><span className="brand-mark"><AudioLines size={23} strokeWidth={2.4}/></span><span>Cypher</span></div>
      <nav className="main-nav" aria-label="Main navigation">
        {visible.map(({page, label, icon: Icon}) => <button key={page} aria-current={state.page === page ? "page" : undefined}
          disabled={state.isRecording && state.page !== page} className={state.page === page ? "nav-item active" : "nav-item"}
          onClick={() => dispatch({type: "SET_PAGE", payload: page})}><Icon size={17}/><span>{label}</span></button>)}
      </nav>
      <div className="account-area"><ThemeToggle/><span className="avatar">{name.slice(0, 1).toUpperCase()}</span>
        <span className="account-name">{name}</span>
        <button className="icon-button" title="Sign out" aria-label="Sign out" disabled={state.isRecording} onClick={() => void signOut()}><LogOut size={18}/></button>
      </div>
    </div>
  </header>;
}
