import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { openDashboard, signInWithPassword, signInWithGoogle } from "@/lib/auth";
import { authCallbackUrl } from "@/lib/supabase";
import AuthLayout from "@/components/AuthLayout";
import GoogleIcon from "@/components/GoogleIcon";
import { setPageMeta } from "@/lib/share";

export default function Login() {
  useEffect(() => {
    setPageMeta({
      title: "Sign in",
      description: "Sign in to SONUS for your tickets, guestlists and event lineups.",
      path: "/login",
    });
  }, []);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // Guests sign in with Google; admins and promoters keep the email and
  // password form, tucked behind the Admin link so it is not the default door.
  const [adminMode, setAdminMode] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signInWithPassword(email, password);
      // Signing in here is only half the job: the dashboard reads its own
      // cookie, so swap the Supabase session for it, then hand over.
      await openDashboard();
    } catch {
      setError("That email and password do not match a staff account. Check both.");
    } finally {
      setBusy(false);
    }
  };

  const google = () => {
    setError(null);
    signInWithGoogle(authCallbackUrl).catch(() =>
      setError("Google sign-in did not finish. Try again."),
    );
  };

  const showAdmin = () => {
    setError(null);
    setAdminMode(true);
  };

  const showGuest = () => {
    setError(null);
    setAdminMode(false);
  };

  return (
    <AuthLayout
      title="SIGN IN"
      subtitle="Your guest list and door pass are behind this door."
      footer={
        <div className="noir-auth-foot noir-auth-foot--split">
          {adminMode ? (
            <Link to="/forgot-password" className="noir-quiet-link">
              Forgot password?
            </Link>
          ) : (
            <>
              <span>No account yet?</span>
              <Link to="/register" className="noir-quiet-link noir-quiet-link--gold">
                Create an account
              </Link>
            </>
          )}
        </div>
      }
    >
      <div className="noir-auth-stack">
        {adminMode ? (
          <>
            <p className="noir-auth-note">
              Admin and promoter accounts sign in with the email and password issued by the team.
            </p>

            <form onSubmit={submit} className="noir-auth-stack">
              <div className="noir-fieldgroup">
                <label className="noir-label" htmlFor="email">
                  Email
                </label>
                <input
                  id="email"
                  className="noir-field"
                  type="email"
                  required
                  autoFocus
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="noir-fieldgroup">
                <div className="noir-labelrow">
                  <label className="noir-label" htmlFor="password">
                    Password
                  </label>
                  <button
                    type="button"
                    className="noir-quiet-link"
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
                <input
                  id="password"
                  className="noir-field"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  placeholder="Your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {error && (
                <p className="noir-auth-error" role="alert">
                  {error}
                </p>
              )}

              <button type="submit" disabled={busy} className="noir-auth-primary">
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>

            <p className="noir-auth-note">
              Promoters, venues and admins add the 6-digit authenticator code after signing in.
            </p>

            <button type="button" className="noir-quiet-link" onClick={showGuest}>
              ← Sign in with Google instead
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={google} className="noir-auth-google">
              <GoogleIcon className="w-4 h-4" />
              Continue with Google
            </button>
            <p className="noir-auth-note">
              Uses the Google account already in this browser. First time here? It creates your guest account.
            </p>

            {error && (
              <p className="noir-auth-error" role="alert">
                {error}
              </p>
            )}

            <div className="noir-auth-or">
              <button
                type="button"
                className="noir-quiet-link"
                aria-expanded={adminMode}
                onClick={showAdmin}
              >
                Admin
              </button>
            </div>
          </>
        )}
      </div>
    </AuthLayout>
  );
}
