import { useEffect, useRef } from "react";
import { AppProvider, useApp } from "./context/AppContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import Login from "./pages/Login";
import { isSupabaseConfigured } from "./lib/supabase";
import { CallProvider } from "./context/CallContext";
import AgentDashboard from "./pages/AgentDashboard";
import SupervisorDashboard from "./pages/SupervisorDashboard";
import AnalyticsDashboard from "./pages/AnalyticsDashboard";
import DemoWorkspace from "./pages/DemoWorkspace";
import { ThemeProvider } from "./context/ThemeContext";
import type { Page } from "./types";
import Overview from "./pages/Overview";
import NewAnalysis from "./pages/NewAnalysis";
import ClaimsPage from "./pages/ClaimsPage";
import KnowledgePage from "./pages/KnowledgePage";
import SettingsPage from "./pages/SettingsPage";
import { pageFromLocation } from "./lib/navigation";

function Router() {
  const { state, dispatch } = useApp();
  const { agent, loading, recovering, demoRole } = useAuth();
  const lastPage = useRef<Page>("login");

  useEffect(() => {
    if (!loading && !agent && state.page !== "login") {
      dispatch({ type: "SET_PAGE", payload: "login" });
    }
    if (!loading && agent && state.page === "login") {
      dispatch({
        type: "SET_PAGE",
        payload: pageFromLocation(window.location.hash, agent.role) ?? "overview",
      });
    }
  }, [agent, loading, state.page, dispatch]);

  useEffect(() => {
    if (!agent || state.page === "login" || demoRole) { lastPage.current = "login"; return; }
    const hash = `#/${state.page}`;
    if (window.location.hash !== hash) {
      if (lastPage.current === "login") window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    lastPage.current = state.page;
  }, [agent, state.page, demoRole]);
  useEffect(() => {
    const onLocation = () => {
      const page = pageFromLocation(window.location.hash, agent?.role);
      if (agent && page && !state.isRecording && !state.activeCall.isProcessing) dispatch({ type: "SET_PAGE", payload: page });
      else if (agent && state.page !== "login") window.history.replaceState(null, "", "#/" + state.page);
    };
    window.addEventListener("popstate", onLocation);
    window.addEventListener("hashchange", onLocation);
    return () => { window.removeEventListener("popstate", onLocation); window.removeEventListener("hashchange", onLocation); };
  }, [agent, dispatch, state.page, state.isRecording, state.activeCall.isProcessing]);

  if (demoRole) return <DemoWorkspace />;
  if (import.meta.env.PROD && !isSupabaseConfigured && import.meta.env.VITE_ENABLE_LOCAL_PREVIEW !== "true") {
    return <Login setupRequired />;
  }
  if (recovering) return <Login />;

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center animate-pulse">
            <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          </div>
          <p className="text-slate-400 text-sm">Loading Cypher AI...</p>
        </div>
      </div>
    );
  }

  if (state.page === "login" || !agent) return <Login />;
  if (state.page === "overview") return <Overview />;
  if (state.page === "analysis") return <NewAnalysis />;
  if (state.page === "claims") return <ClaimsPage />;
  if (state.page === "knowledge") return <KnowledgePage />;
  if (state.page === "settings") return <SettingsPage />;
  if (state.page === "agent") return <CallProvider><AgentDashboard /></CallProvider>;
  if (state.page === "supervisor" && agent.role !== "agent") return <SupervisorDashboard />;
  if (state.page === "analytics" && agent.role !== "agent") return <AnalyticsDashboard />;

  return <CallProvider><AgentDashboard /></CallProvider>;
}

export default function App() {
  return (
    <ThemeProvider><AuthProvider>
      <AppProvider>
        <Router />
      </AppProvider>
    </AuthProvider></ThemeProvider>
  );
}
