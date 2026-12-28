import { useState } from "react";
import { AudioLines, ArrowRight, Eye, EyeOff, LockKeyhole, ExternalLink, Headphones, UsersRound } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import ThemeToggle from "../components/ThemeToggle";

export default function Login({ setupRequired = false }: { setupRequired?: boolean }) {
  const { signIn, signUp, resetPassword, updatePassword, recovering, authMode, authError, demoSignIn } = useAuth();
  const [mode, setMode] = useState<"signin"|"signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"agent" | "supervisor">("agent");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const result = recovering ? await updatePassword(password) : mode === "signin" ? await signIn(email,password) :
        await signUp({email,password,name,role});
      if (result.error) setError(result.error);
      else if ("needsEmailConfirmation" in result && result.needsEmailConfirmation) {
        setMessage("Check your email to confirm your account, then sign in." +
          (role === "supervisor" ? " Your supervisor request needs administrator approval." : "")); setMode("signin"); setPassword("");
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not sign in. Try again."); }
    finally { setBusy(false); }
  };
  const reset = async () => {
    setError(""); setMessage(""); setBusy(true);
    try { const result = await resetPassword(email); if (result.error) setError(result.error); else setMessage(result.message ?? "Check your email."); }
    catch { setError("Could not send the reset link."); } finally { setBusy(false); }
  };
  return <main className="auth-layout">
    <section className="auth-visual">
      <div className="brand"><span className="brand-mark"><AudioLines size={24}/></span><span>Cypher</span></div>
      <div className="auth-art" aria-hidden="true">{[20,33,48,66,88,112,76,50,92,132,104,72,45,62,35,22].map((h,i) => <i key={i} style={{height:h,animationDelay:i*55+"ms"}}/>)}</div>
      <div className="auth-intro"><p className="eyebrow">Claims workspace</p><h1>Conversations, clearly captured.</h1>
        <p>Transcribe calls, review voice signals and keep follow-up answers together.</p></div>
    </section>
    <section className="auth-form-area">
      <div className="auth-theme"><ThemeToggle/></div>
      <div className="auth-card">
        {setupRequired ? <>
          <span className="icon-tile"><LockKeyhole size={20}/></span>
          <h2>Connect authentication</h2><p className="auth-description">This deployment needs a Supabase project before accounts can sign in.</p>
          <ol className="setup-list"><li>Create a Supabase project and run the SQL migrations in the repository.</li>
            <li>In Vercel, add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> using the project URL and public key.</li>
            <li>Set the Supabase Auth Site URL to this deployment and redeploy.</li></ol>
          <a className="text-action" href="https://supabase.com/docs/guides/auth/quickstarts/react" target="_blank" rel="noreferrer">Supabase setup guide <ExternalLink size={15}/></a>
        </> : <>
          <p className="eyebrow">Account access</p><h2>{recovering ? "Set a new password" : mode === "signin" ? "Sign in to Cypher" : "Create an account"}</h2>
          <p className="auth-description">{recovering ? "Enter your new password below." : mode === "signin" ? "Open your claims workspace." : "Set up your claims workspace profile."}</p>
          {!recovering && <div className="segmented auth-tabs">{(["signin","signup"] as const).map(m => <button key={m} className={m === mode ? "selected" : ""}
            onClick={() => {setMode(m);setError("");setMessage("");}}>{m === "signin" ? "Sign in" : "Create account"}</button>)}</div>}
          <form className="auth-form" onSubmit={submit}>
            {!recovering && mode === "signup" && <label>Full name<input className="control" required autoComplete="name" value={name} onChange={e => setName(e.target.value)} placeholder="Your full name"/></label>}
            {!recovering && mode === "signup" && <fieldset className="role-picker">
              <legend>Requested role</legend>
              {(["agent", "supervisor"] as const).map(r => <label key={r} className={"role-option" + (role === r ? " selected" : "")}>
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)}/>
                <span><strong>{r === "agent" ? "Agent" : "Supervisor"}</strong>
                  <small>{r === "agent" ? "Capture and review claim conversations" : "Review the queue · approval required"}</small></span>
              </label>)}
              {role === "supervisor" && <p className="field-help">Your account starts with agent access. An administrator must approve supervisor access.</p>}
            </fieldset>}
            {!recovering && <label>Email address<input className="control" type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com"/></label>}
            <label>Password<div className="password-field"><input className="control" type={visible ? "text" : "password"} required minLength={mode === "signup" && !recovering ? 8 : 6}
              autoComplete={recovering || mode === "signup" ? "new-password" : "current-password"} value={password} onChange={e => setPassword(e.target.value)} placeholder={mode === "signup" && !recovering ? "At least 8 characters" : "Enter your password"}/>
              <button type="button" className="icon-button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
            {(error || authError) && <p className="inline-error" role="alert">{error || authError}</p>}{message && <p className="inline-success" role="status">{message}</p>}
            <button className="primary-action" disabled={busy}>{busy ? "Please wait…" : recovering ? "Update password" : mode === "signin" ? "Sign in" : "Create account"} <ArrowRight size={17}/></button>
          </form>
          {!recovering && mode === "signin" && authMode === "supabase" && <button className="text-action" disabled={!email || busy} onClick={() => void reset()}>Send password reset link</button>}
          {authMode === "local" && <p className="field-help">Local preview. Accounts are stored in this browser.</p>}
        </>}
        {!recovering && <section className="demo-access" aria-label="Demo access">
          <h3>Explore the demo</h3><p>Try a sample workspace without an account. No live records are used.</p>
          <div className="demo-buttons">
            <button type="button" className="secondary-action" onClick={() => void demoSignIn("agent")}><Headphones size={17}/> Agent demo</button>
            <button type="button" className="secondary-action" onClick={() => void demoSignIn("supervisor")}><UsersRound size={17}/> Supervisor demo</button>
          </div>
        </section>}
      </div>
    </section>
  </main>;
}
