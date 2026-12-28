import { useState } from "react";
import { RefreshCw, ShieldCheck } from "lucide-react";
import AppLayout from "../components/layout/AppLayout";
import { useTheme } from "../context/ThemeContext";
import { useAuth } from "../context/AuthContext";
import { useApp } from "../context/AppContext";
import { useServiceHealth } from "../hooks/useServiceHealth";

export default function SettingsPage() {
  const { theme, toggleTheme } = useTheme();
  const { agent, enableSupervisor, signOut } = useAuth();
  const { notify } = useApp();
  const { status, health, refresh } = useServiceHealth();
  const [busy, setBusy] = useState(false);
  const enable = async () => {
    if (!window.confirm("Supervisor access includes shared claim records. Enable it for this account?")) return;
    setBusy(true);
    try { const r = await enableSupervisor(); notify(r.error || "Supervisor access enabled.", r.error ? "error" : "success"); }
    catch { notify("Could not enable supervisor access.", "error"); }
    finally { setBusy(false); }
  };
  return <AppLayout><div className="product-heading"><div><p className="product-eyebrow">Workspace preferences</p><h1>Settings</h1>
    <p>Manage your appearance, account and service connection.</p></div></div>
    <div className="product-settings">
      <section className="product-panel"><h2>Appearance</h2><p>Current theme · {theme}</p>
        <button className="product-secondary" onClick={toggleTheme}>Switch to {theme === "dark" ? "light" : "dark"} theme</button></section>
      <section className="product-panel"><h2>Service connection</h2><p><i className={"health-dot " + status}/> API {status}</p>
        {health?.backends && <dl className="product-facts">{Object.entries(health.backends).map(([k,v]) => <div key={k}><dt>{k.replace(/_/g, " ")}</dt><dd>{v}</dd></div>)}</dl>}
        <button className="product-secondary" disabled={status === "connecting"} onClick={refresh}><RefreshCw size={15}/> Check connection</button></section>
      <section className="product-panel"><h2>Account</h2><p>{agent?.name || agent?.email} · {agent?.role}</p>
        <div className="product-actions"><button className="product-secondary" onClick={() => void signOut()}>Sign out</button>
        {agent?.role === "agent" && <button className="product-secondary" disabled={busy} onClick={() => void enable()}><ShieldCheck size={16}/> Enable supervisor access</button>}</div>
        <p className="product-muted">Supervisor access includes shared records. Restrict self-service role upgrades before using real customer data.</p></section>
    </div>
  </AppLayout>;
}
