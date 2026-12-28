import { useState } from "react";
import { Shield, Eye, EyeOff, Loader2, Mic, Lock, User, CheckCircle2, FileSearch, Languages } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useApp } from "../context/AppContext";

export default function Login() {
  const { signIn, signUp, resetPassword, demoSignIn, authMode, loading } = useAuth();
  const { dispatch } = useApp();

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [department, setDepartment] = useState("Auto & Health Claims");
  const [role, setRole] = useState<"agent" | "supervisor">("agent");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const goTo = (page: "agent" | "supervisor") => {
    dispatch({ type: "SET_PAGE", payload: page });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setSubmitting(true);

    try {
      if (mode === "signin") {
        const { error: err } = await signIn(email, password);
        if (err) {
          setError(err);
        } else {
          goTo("agent");
        }
      } else {
        const { error: err, needsEmailConfirmation } = await signUp({
          email,
          password,
          name,
          role,
          department,
        });
        if (err) {
          setError(err);
        } else if (needsEmailConfirmation) {
          setInfo("Account created! Please check your email to confirm your address before signing in.");
          setMode("signin");
        } else {
          goTo(role === "supervisor" ? "supervisor" : "agent");
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async () => {
    setError("");
    setInfo("");
    const res = await resetPassword(email);
    if (res.error) setError(res.error);
    else if (res.message) setInfo(res.message);
  };

  const handleDemo = async (demoRole: "agent" | "supervisor") => {
    await demoSignIn(demoRole);
    goTo(demoRole === "supervisor" ? "supervisor" : "agent");
  };

  return (
    <div className="min-h-screen bg-[#070d1a] flex">
      <div className="hidden lg:flex flex-col flex-1 bg-gradient-to-br from-slate-950 via-[#0d1c36] to-slate-950 border-r border-slate-800/70 relative overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none opacity-25"
          style={{
            backgroundImage:
              "radial-gradient(circle at 20% 25%, rgba(14,165,233,0.22), transparent 40%), radial-gradient(circle at 80% 75%, rgba(16,185,129,0.16), transparent 45%)",
          }}
        />

        <div className="relative z-10 flex flex-col justify-between h-full px-14 py-12">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
              <Shield className="w-5 h-5 text-white" />
            </div>
            <div>
              <p className="text-white font-bold text-xl tracking-tight leading-none">CYPHER</p>
              <p className="text-cyan-400 text-xs mt-1">Insurance Claims Intelligence</p>
            </div>
          </div>

          <div className="max-w-lg">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 mb-5">
              <Lock className="w-3 h-3" />
              DPDP-Aligned · Human Review Only
            </span>
            <h1 className="text-4xl font-bold text-white leading-[1.15] mb-4">
              Live call guidance &amp;<br />voice-stress triage
            </h1>
            <p className="text-slate-400 text-base leading-relaxed mb-8">
              Real-time speech transcription, acoustic shakiness and noise analysis, policy-grounded follow-up questions, answer notes, and per-agent claims prioritization.
            </p>

            <div className="grid grid-cols-2 gap-3.5">
              {[
                { icon: Mic, label: "Voice & Transcript", desc: "Live mic, WAV & Speech-to-Text" },
                { icon: FileSearch, label: "Policy RAG Q&A", desc: "Contextual prompts & answer notes" },
                { icon: Languages, label: "Multilingual NLP", desc: "English + Indian languages" },
                { icon: Shield, label: "No Auto-Fraud", desc: "Assistive human review flags only" },
              ].map(({ icon: Icon, label, desc }) => (
                <div
                  key={label}
                  className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900/70 border border-slate-800/80"
                >
                  <div className="w-8 h-8 rounded-lg bg-cyan-500/15 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-cyan-400" />
                  </div>
                  <div>
                    <p className="text-slate-100 text-sm font-medium">{label}</p>
                    <p className="text-slate-500 text-xs mt-0.5">{desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-slate-600 text-xs">
            Auth backend:{" "}
            <span className="text-slate-400 font-medium">
              {authMode === "supabase" ? "Supabase Auth" : "Local browser auth (set VITE_SUPABASE_* for cloud auth)"}
            </span>
          </p>
        </div>
      </div>

      <div className="flex flex-col justify-center w-full lg:w-[460px] shrink-0 px-8 sm:px-12 py-10">
        <div className="lg:hidden flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <div>
            <p className="text-white font-bold text-lg leading-none">CYPHER</p>
            <p className="text-cyan-400 text-xs">Claims Intelligence</p>
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 mb-6 w-full">
          <button
            type="button"
            onClick={() => {
              setMode("signin");
              setError("");
              setInfo("");
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
              mode === "signin" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError("");
              setInfo("");
            }}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
              mode === "signup" ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            Create Account
          </button>
        </div>

        <h2 className="text-2xl font-bold text-white mb-1">
          {mode === "signin" ? "Welcome back" : "Create your account"}
        </h2>
        <p className="text-slate-400 text-sm mb-6">
          {mode === "signin"
            ? "Sign in to open the Cypher claims console"
            : authMode === "supabase"
            ? "Register with your work email via Supabase Auth"
            : "Register a local workspace account in this browser"}
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs leading-relaxed">
            {error}
          </div>
        )}

        {info && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{info}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === "signup" && (
            <>
              <div>
                <label className="block text-slate-300 text-xs font-medium mb-1.5">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Priya Sharma"
                  className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-colors"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 text-xs font-medium mb-1.5">Role</label>
                  <select
                    value={role}
                    onChange={e => setRole(e.target.value as "agent" | "supervisor")}
                    className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-500"
                  >
                    <option value="agent">Claims Agent</option>
                    <option value="supervisor">Supervisor</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-300 text-xs font-medium mb-1.5">Department</label>
                  <input
                    type="text"
                    value={department}
                    onChange={e => setDepartment(e.target.value)}
                    placeholder="Auto Claims"
                    className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-3 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-slate-300 text-xs font-medium mb-1.5">Email</label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="agent@company.com"
              className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-4 py-2.5 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-colors"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-slate-300 text-xs font-medium">Password</label>
              {mode === "signin" && (
                <button
                  type="button"
                  onClick={handleForgot}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showPass ? "text" : "password"}
                required
                minLength={6}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full bg-slate-900 border border-slate-700/80 rounded-xl px-4 py-2.5 pr-11 text-white placeholder-slate-500 text-sm focus:outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                aria-label="Toggle password visibility"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || loading}
            className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-xl transition-all shadow-lg shadow-blue-600/20 mt-1 text-sm"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "signin" ? "Sign In" : "Create Account"}
          </button>
        </form>

        <div className="flex items-center gap-3 my-5">
          <div className="flex-1 h-px bg-slate-800" />
          <span className="text-slate-500 text-[11px]">or instant demo access</span>
          <div className="flex-1 h-px bg-slate-800" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => handleDemo("agent")}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-cyan-500/40 hover:bg-slate-800/80 transition-all text-left"
          >
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 flex items-center justify-center shrink-0">
              <User className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <p className="text-white text-xs font-semibold">Agent Demo</p>
              <p className="text-slate-500 text-[11px]">Live calls &amp; claims</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleDemo("supervisor")}
            className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-cyan-500/40 hover:bg-slate-800/80 transition-all text-left"
          >
            <div className="w-8 h-8 rounded-lg bg-cyan-600/20 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-cyan-400" />
            </div>
            <div>
              <p className="text-white text-xs font-semibold">Supervisor</p>
              <p className="text-slate-500 text-[11px]">Triage &amp; monitor</p>
            </div>
          </button>
        </div>

        <p className="text-slate-600 text-[11px] text-center mt-6">
          {authMode === "supabase"
            ? "Authenticated with Supabase"
            : "Standalone Preview Mode · Local SHA-256 auth & in-browser acoustic DSP"}
        </p>
      </div>
    </div>
  );
}
