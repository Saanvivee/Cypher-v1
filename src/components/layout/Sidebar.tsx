import { useEffect, useRef } from "react";
import { LogOut, ShieldCheck, X } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useAuth } from "../../context/AuthContext";
import { navigation } from "../../lib/navigation";
import type { Page } from "../../types";

export default function Sidebar({ open, close, health }: {
  open: boolean; close: () => void; health: string;
}) {
  const { state, dispatch } = useApp();
  const { agent, signOut } = useAuth();
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const element = sidebar.current;
    const focusable = () => Array.from(element?.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]") ?? []).filter(el => el.getClientRects().length > 0);
    focusable()[0]?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = focusable(), first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    const resize = () => { if (window.innerWidth > 1200) close(); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", trap);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("keydown", trap); window.removeEventListener("resize", resize);
      document.body.style.overflow = previousOverflow; previous?.focus();
    };
  }, [open, close]);
  const name = agent?.name || agent?.email || "Account";
  const navigate = (page: Page) => {
    dispatch({ type: "SET_PAGE", payload: page });
    close();
  };
  return <>
    {open && <button className="product-scrim" aria-label="Close navigation" onClick={close}/>}
    <aside ref={sidebar} className={"product-sidebar" + (open ? " is-open" : "")}
      role={open ? "dialog" : undefined} aria-modal={open ? true : undefined} aria-label="Workspace sidebar">
      <div className="product-brand">
        <span className="product-mark"><ShieldCheck size={23}/></span>
        <div className="sidebar-copy"><strong>Cypher</strong><small>INSURANCE INTELLIGENCE</small></div>
        <button className="product-icon drawer-close" aria-label="Close navigation" onClick={close}><X size={18}/></button>
      </div>
      <div className="product-nav-label sidebar-copy">Workspace</div>
      <nav aria-label="Main navigation" className="product-nav">
        {navigation.filter(link => link.page !== "settings" && (!("supervisor" in link) || agent?.role !== "agent")).map(({page, label, icon: Icon}) =>
          <button key={page} title={label} aria-label={label} aria-current={state.page === page ? "page" : undefined}
            disabled={(state.isRecording || state.activeCall.isProcessing) && state.page !== page}
            className={state.page === page ? "is-active" : ""} onClick={() => navigate(page)}>
            <Icon size={19}/><span className="sidebar-copy">{label}</span>
          </button>)}
      </nav>
      <div className="product-sidebar-bottom">
        <div className="product-health sidebar-copy"><i className={"health-dot " + health}/><span>System {health === "online" ? "connected" : health}</span></div>
        <nav className="product-nav" aria-label="Account navigation">
          <button title="Settings" aria-label="Settings" aria-current={state.page === "settings" ? "page" : undefined}
            disabled={state.isRecording || state.activeCall.isProcessing} className={state.page === "settings" ? "is-active" : ""}
            onClick={() => navigate("settings")}>{(() => { const Icon = navigation[navigation.length - 1].icon; return <Icon size={19}/>; })()}<span className="sidebar-copy">Settings</span></button>
        </nav>
        <div className="product-account"><span className="product-avatar">{name.slice(0, 1).toUpperCase()}</span>
          <div className="sidebar-copy"><strong>{name}</strong><small>{agent?.role}</small></div>
          <button className="product-icon" aria-label="Sign out" title="Sign out" disabled={state.isRecording || state.activeCall.isProcessing} onClick={() => void signOut()}><LogOut size={17}/></button>
        </div>
      </div>
    </aside>
  </>;
}
