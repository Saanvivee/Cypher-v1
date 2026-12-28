import { createContext, useContext, useEffect, useState, useCallback } from "react";
import type { ReactNode } from "react";
import { supabase, isSupabaseConfigured } from "../lib/supabase";
import type { Agent, UserRole } from "../types";

interface LocalAccountRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  department: string;
  passwordHash: string;
  salt: string;
}

interface AuthContextValue {
  user: { id: string; email: string } | null;
  agent: Agent | null;
  loading: boolean;
  authError: string;
  recovering: boolean;
  demoRole: "agent" | "supervisor" | null;
  enableSupervisor: () => Promise<{ error: string | null }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  authMode: "supabase" | "local";
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (params: {
    email: string;
    password: string;
    name: string;
    role: "agent" | "supervisor";
    department?: string;
  }) => Promise<{ error: string | null; needsEmailConfirmation?: boolean }>;
  resetPassword: (email: string) => Promise<{ error: string | null; message?: string }>;
  signOut: () => Promise<void>;
  demoSignIn: (role: "agent" | "supervisor") => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LOCAL_ACCOUNTS_KEY = "cypher_local_accounts_v1";
const SESSION_KEY = "cypher_active_session_v1";

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function loadLocalAccounts(): LocalAccountRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as LocalAccountRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalAccounts(accounts: LocalAccountRecord[]) {
  localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
}

function buildAgentProfile(params: {
  id: string;
  userId: string;
  email: string;
  name?: string;
  role?: UserRole;
  department?: string;
}): Agent {
  const now = new Date().toISOString();
  return {
    id: params.id,
    user_id: params.userId,
    name: params.name?.trim() || "Agent",
    email: params.email,
    role: params.role ?? "agent",
    status: "available",
    avatar_url: "",
    department: params.department?.trim() || (params.role === "supervisor" ? "Claims Operations" : "Claims Intake"),
    calls_handled: 0,
    avg_stress_score: 0,
    created_at: now,
    updated_at: now,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [demoRole, setDemoRole] = useState<"agent" | "supervisor" | null>(null);

  const authMode: "supabase" | "local" = isSupabaseConfigured ? "supabase" : "local";

  const persistSession = (u: { id: string; email: string }, a: Agent) => {
    setUser(u);
    setAgent(a);
    if (!supabase) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ user: u, agent: a }));
  };

  const clearSession = () => {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem("cypher_demo_user");
    setUser(null);
    setAgent(null);
  };

  const fetchOrCreateSupabaseAgent = useCallback(
    async (userId: string, email: string, meta?: Record<string, unknown>) => {
      if (!supabase) return buildAgentProfile({ id: userId, userId, email });
        const { data, error: lookupError } = await supabase
          .from("agents")
          .select("*")
          .eq("user_id", userId)
          .maybeSingle();
        if (lookupError) throw new Error("Could not load your agent profile. Check the Supabase migrations and access policies.");
        if (data) {
          const found = data as Agent;
          return found;
        }
        const profile = buildAgentProfile({
          id: userId,
          userId,
          email,
          name: typeof meta?.name === "string" ? meta.name : undefined,
          role: meta?.requested_role === "supervisor" ? "supervisor" : "agent",
          department: typeof meta?.department === "string" ? meta.department : undefined,
        });
        const { data: inserted, error: insertError } = await supabase
          .from("agents")
          .insert(
            {
              user_id: userId,
              name: profile.name,
              email,
              role: profile.role,
              department: profile.department,
              status: "available",
            }
          )
          .select()
          .maybeSingle();
        if (insertError || !inserted) {
          // A concurrent auth event may have created the profile first.
          const { data: existing } = await supabase.from("agents").select("*").eq("user_id", userId).maybeSingle();
          if (existing) return existing as Agent;
          throw new Error("Could not create your agent profile. Check the Supabase migrations and access policies.");
        }
        return inserted as Agent;
    },
    []
  );

  useEffect(() => {
    if (!supabase) {
      const stored = sessionStorage.getItem(SESSION_KEY);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (parsed?.user && parsed?.agent) {
            setUser(parsed.user); setAgent(parsed.agent);
          }
        } catch { sessionStorage.removeItem(SESSION_KEY); }
      }
      setLoading(false);
      return;
    }
    let live = true;
    let revision = 0;
    // The callback stays synchronous so Supabase can release its auth lock.
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      const current = ++revision;
      if (event === "SIGNED_OUT" || !session?.user) {
        clearSession();
        setRecovering(false);
        setLoading(false);
        return;
      }
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      const u = session.user;
      setUser({ id: u.id, email: u.email ?? "" });
      window.setTimeout(() => {
        if (!live || revision !== current) return;
        void fetchOrCreateSupabaseAgent(u.id, u.email ?? "", u.user_metadata)
          .then(profile => { if (live && revision === current) { setAgent(profile); setAuthError(""); } })
          .catch(error => {
            if (live && revision === current) {
              setAgent(null);
              setAuthError(error instanceof Error ? error.message : "Could not load your agent profile.");
            }
          })
          .finally(() => { if (live && revision === current) setLoading(false); });
      }, 0);
    });
    return () => { live = false; listener.subscription.unsubscribe(); };
  }, [fetchOrCreateSupabaseAgent]);

  const signIn = async (email: string, password: string) => {
    setDemoRole(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { error: "Please enter a valid email address." };
    }
    if (!password || password.length < 6) {
      return { error: "Password must be at least 6 characters." };
    }
    sessionStorage.removeItem("cypher_demo_user");

    if (supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) {
        if (error.message.toLowerCase().includes("email not confirmed")) {
          return { error: "Please confirm your email address before signing in." };
        }
        return { error: error.message };
      }
      if (data.user) {
        const profile = await fetchOrCreateSupabaseAgent(
          data.user.id,
          data.user.email ?? cleanEmail,
          data.user.user_metadata
        );
        persistSession({ id: data.user.id, email: data.user.email ?? cleanEmail }, profile);
      }
      return { error: null };
    }

    // Local browser auth fallback when Supabase env vars aren't configured.
    const accounts = loadLocalAccounts();
    const match = accounts.find(a => a.email === cleanEmail);
    if (!match) {
      return {
        error: "No local account found for this email. Switch to 'Create Account' or use Demo access.",
      };
    }
    const candidateHash = await sha256Hex(`${match.salt}:${password}`);
    if (candidateHash !== match.passwordHash) {
      return { error: "Incorrect password. Please try again." };
    }
    const profile = buildAgentProfile({
      id: match.id,
      userId: match.id,
      email: match.email,
      name: match.name,
      role: match.role,
      department: match.department,
    });
    persistSession({ id: match.id, email: match.email }, profile);
    return { error: null };
  };

  const signUp = async (params: {
    email: string;
    password: string;
    name: string;
    role: "agent" | "supervisor";
    department?: string;
  }) => {
    setDemoRole(null);
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.name.trim();
    if (!cleanName) return { error: "Please enter your full name." };
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { error: "Please enter a valid email address." };
    }
    if (params.password.length < 8) {
      return { error: "Password must be at least 8 characters." };
    }
    sessionStorage.removeItem("cypher_demo_user");

    if (supabase) {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: params.password,
        options: {
          data: {
            name: cleanName,
            role: params.role,
            requested_role: params.role,
            department: params.department || (params.role === "supervisor" ? "Claims Operations" : "Claims Intake"),
          },
        },
      });
      if (error) return { error: error.message };
      if (data.user && !data.session) {
        return { error: null, needsEmailConfirmation: true };
      }
      if (data.user) {
        const profile = await fetchOrCreateSupabaseAgent(data.user.id, cleanEmail, {
          name: cleanName,
          requested_role: params.role,
          department: params.department,
        });
        persistSession({ id: data.user.id, email: cleanEmail }, profile);
      }
      return { error: null };
    }

    // Local browser auth fallback.
    const accounts = loadLocalAccounts();
    if (accounts.some(a => a.email === cleanEmail)) {
      return { error: "An account with this email already exists. Please sign in." };
    }
    const salt = crypto.randomUUID();
    const passwordHash = await sha256Hex(`${salt}:${params.password}`);
    const id = `local_${Date.now()}`;
    const dept = params.department?.trim() || (params.role === "supervisor" ? "Claims Operations" : "Claims Intake");
    accounts.push({
      id,
      email: cleanEmail,
      name: cleanName,
      role: params.role,
      department: dept,
      passwordHash,
      salt,
    });
    saveLocalAccounts(accounts);
    const profile = buildAgentProfile({
      id,
      userId: id,
      email: cleanEmail,
      name: cleanName,
      role: params.role,
      department: dept,
    });
    persistSession({ id, email: cleanEmail }, profile);
    return { error: null };
  };

  const resetPassword = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { error: "Enter your email address first." };
    }
    if (supabase) {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      });
      if (error) return { error: error.message };
      return { error: null, message: "Password reset link sent. Check your inbox." };
    }
    return {
      error: null,
      message: "Local preview mode does not send emails. Create a new local account or use Demo access.",
    };
  };

  const enableSupervisor = async (): Promise<{ error: string | null }> => {
    if (!user || !agent) return { error: "Sign in first." };
    if (agent.role !== "agent") return { error: null };
    if (supabase) {
      const { data, error } = await supabase.from("agents")
        .update({ role: "supervisor" }).eq("user_id", user.id).select().single();
      if (error || !data) return { error: "Could not enable supervisor access. Check the database migration." };
      persistSession(user, data as Agent);
    } else {
      const accounts = loadLocalAccounts();
      const account = accounts.find(a => a.id === user.id);
      if (!account) return { error: "Local account not found." };
      account.role = "supervisor";
      saveLocalAccounts(accounts);
      persistSession(user, { ...agent, role: "supervisor" });
    }
    return { error: null };
  };

  const signOut = async () => {
    if (demoRole) {
      setDemoRole(null);
      return;
    }
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch {
        /* ignore */
      }
    }
    clearSession();
  };

  const demoSignIn = async (role: "agent" | "supervisor") => {
    setDemoRole(role);
  };

  const updatePassword = async (password: string) => {
    if (!supabase || !recovering) return { error: "Open the password reset link first." };
    if (password.length < 6) return { error: "Password must be at least 6 characters." };
    const { error } = await supabase.auth.updateUser({ password });
    if (!error) setRecovering(false);
    return { error: error?.message ?? null };
  };

  return (
    <AuthContext.Provider
      value={{ user, agent, loading, authError, recovering, demoRole, enableSupervisor, updatePassword, authMode, signIn, signUp, resetPassword, signOut, demoSignIn }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
