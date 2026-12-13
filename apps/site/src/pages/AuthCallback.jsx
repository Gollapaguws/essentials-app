import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { DASHBOARD_ROLES } from "@essentials/auth";
import { authCallbackUrl, supabase } from "@/lib/supabase";
import { fetchMe, openDashboard, signInWithGoogle } from "@/lib/auth";
import { setPageMeta, setRobots } from "@/lib/share";

/** @type {import('react').CSSProperties} */
const style = { minHeight: "80vh", display: "grid", placeItems: "center", padding: 24, textAlign: "center" };
// The state line is the page's only heading, so it is an h1. These declarations
// keep the small tracked-out look the loading and error states have always had.
const stateLine = { margin: "1em 0", fontSize: "inherit", fontWeight: 400, letterSpacing: 2 };

/**
 * PKCE landing page for every Supabase redirect (sign-in link, OAuth, recovery).
 * The verifier lives in this browser, so the exchange has to happen here, not on a server.
 */
export default function AuthCallback() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // useSearchParams() hands back a fresh object on every render, so the effect
  // must depend on the plain strings instead. Depending on the object re-ran the
  // exchange after each setError, which fired /auth/me in a loop until the API
  // rate-limited it — and the page then reported "account could not be loaded".
  const code = params.get("code");
  const type = params.get("type");
  const providerError = params.get("error_description");
  const handled = useRef(null);

  // The exchange runs in the browser, so whatever <head> the shell shipped with
  // is what a crawler and an unfurler keep. Without tags of its own this page
  // published the label's defaults — including the SONUS title on the apex — and
  // advertised itself as indexable. It is a transient handler: name it and keep
  // it out of the index.
  useEffect(() => {
    setPageMeta({
      title: "Signing you in",
      description: "Finishing your sign-in and returning you to the site.",
      path: "/auth/callback",
    });
    setRobots("noindex,follow");
  }, []);

  useEffect(() => {
    const key = `${code ?? ""}|${type ?? ""}|${providerError ?? ""}|${attempt}`;
    if (handled.current === key) return;
    handled.current = key;

    if (providerError) {
      setError(providerError);
      return;
    }
    if (!code) {
      // Recovery links get the reset screen either way: it explains a spent link
      // and offers a fresh one, so nobody is stranded on a sign-in failure here.
      if (type === "recovery") {
        navigate("/reset-password?recovery=1", { replace: true });
        return;
      }
      setError("This link is incomplete or has expired.");
      return;
    }

    (async () => {
      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
      if (exchangeError) {
        // A used or expired recovery link cannot open a session; send it to the
        // screen that can explain that and mint a new one.
        if (type === "recovery") {
          navigate("/reset-password?recovery=1", { replace: true });
          return;
        }
        setError("This link has expired. Request a new one.");
        return;
      }

      if (type === "recovery") {
        navigate("/reset-password?recovery=1", { replace: true });
        return;
      }

      // The exchange just succeeded, so the session exists; a throttled
      // identity read says nothing about it. Back off and retry instead of
      // stranding the user with a "request a new link" dead end.
      let me = null;
      for (let i = 0; i < 3; i++) {
        me = await fetchMe();
        if (me) break;
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** i));
      }
      if (!me) {
        setError("Signed in, but your account could not be loaded. Wait a moment, then try again.");
        return;
      }
      // Promoters and other staff have a dashboard, and two-step setup happens
      // there — hand them over exactly like the password form does. Guests and
      // signed-out-onboarding accounts stay on the public site.
      if (DASHBOARD_ROLES.includes(me.user.role ?? "guest")) {
        // Google (and any other OAuth) lands here with a Supabase session, not
        // the dashboard's cookie — exchange it before handing over.
        await openDashboard();
        return;
      }
      navigate("/", { replace: true });
    })();
  }, [code, type, providerError, navigate, attempt]);

  const retryLoad = () => {
    setError(null);
    setAttempt((n) => n + 1);
  };

  // A provider error means the retry that works is the provider again — sending
  // someone to a "new link" screen after a refused Google sign-in is a dead end.
  // An expired or incomplete link is the other way round.
  const oauthFailed = Boolean(providerError);

  const retryGoogle = () => {
    setRetrying(true);
    signInWithGoogle(authCallbackUrl).catch(() => {
      setRetrying(false);
      setError("Google sign-in did not start. Check your connection and try again.");
    });
  };

  return (
    <div className="noir" style={style}>
      {error ? (
        <div style={{ display: "grid", gap: 12, maxWidth: 420, justifyItems: "center" }}>
          <h1 style={stateLine}>SIGN-IN FAILED</h1>
          <p style={{ opacity: 0.7 }}>{error}</p>
          {oauthFailed ? (
            <button type="button" className="noir-btn" onClick={retryGoogle} disabled={retrying}>
              {retrying ? "Opening Google…" : "Try Google again"}
            </button>
          ) : (
            <>
              <button type="button" className="noir-btn" onClick={retryLoad}>
                Try again
              </button>
              <Link to="/forgot-password" className="noir-quiet-link noir-quiet-link--tap">
                Send me a new link
              </Link>
            </>
          )}
          <Link to="/login" className="noir-quiet-link noir-quiet-link--tap">
            Back to sign in
          </Link>
        </div>
      ) : (
        <h1 style={stateLine}>SIGNING YOU IN…</h1>
      )}
    </div>
  );
}
