"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { landingPath, type MeResponse } from "@essentials/auth";
import { isTransient, session } from "@/lib/session";
import { nextPath, withNext } from "@/lib/nextPath";
import { InfoTip } from "@/components/Tooltip";

/**
 * First sign-in for a new address: the account was set up with someone else's
 * password, so the owner picks their own before anything else opens.
 */
export default function SetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const leave = (me: MeResponse) =>
    router.replace(
      me.mfaRequired
        ? withNext("/auth/mfa", window.location.search)
        : (nextPath(window.location.search) ?? landingPath(me.user.role ?? "guest")),
    );

  useEffect(() => {
    // Read here rather than with useSearchParams so the page keeps prerendering.
    const isRecovery = new URLSearchParams(window.location.search).get("recovery") === "1";
    setRecovery(isRecovery);
    (async () => {
      let me: MeResponse;
      try {
        me = await session.me();
      } catch (error) {
        // A throttled identity read is not a missing session: bouncing to
        // /login strands recovery links. Stay and let the user reload instead.
        if (isTransient(error)) {
          setChecking(false);
          setError("We couldn't confirm your session just now. Reload and try again.");
          return;
        }
        router.replace(withNext("/login", window.location.search));
        return;
      }
      // Already done, or never needed: don't trap the account on this screen.
      // A recovery link is allowed through even when no reset was pending.
      if (!isRecovery && !me.mustResetPassword) {
        leave(me);
        return;
      }
      setChecking(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);

    try {
      // The API clears the first-login flag, then signs every session out. The
      // browser must prove the new password once instead of keeping the old one.
      await session.setPassword(password);
      // Sign in again with the new password, and keep the invite that sent the
      // visitor here: the reset hop is a full page load, so the path rides along.
      const back = nextPath(window.location.search);
      window.location.replace(`/dashboard/login?reset=1${back ? `&next=${encodeURIComponent(back)}` : ""}`);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center px-6">
      <div className="w-full max-w-md border border-line bg-surface rounded-2xl p-8 space-y-4">
        <h1 className="text-neon text-2xl font-black tracking-widest">CHOOSE A NEW PASSWORD</h1>
        <p className="text-muted text-sm">
          {recovery
            ? "You opened a recovery link. Choose a new password — the old one stops working straight away."
            : "This is the first sign-in for this address. Set your own password — the one it was created with stops working for you here."}
        </p>

        {checking ? (
          <p className="text-muted text-sm tracking-widest">LOADING…</p>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-widest text-muted">
                <label htmlFor="password">New password</label>
                <InfoTip label="At least 12 characters. Use a phrase you have not used on another service." />
              </div>
              <input
                id="password"
                className="w-full bg-bg border border-line rounded-lg px-4 py-3 outline-none focus:border-neon"
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-widest text-muted">
                <label htmlFor="confirm">Repeat password</label>
                <InfoTip label="Typed twice so a slip of the finger cannot lock you out of the account." />
              </div>
              <input
                id="confirm"
                className="w-full bg-bg border border-line rounded-lg px-4 py-3 outline-none focus:border-neon"
                type="password"
                autoComplete="new-password"
                minLength={12}
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>

            <button
              disabled={busy}
              className="w-full bg-neon text-bg font-black tracking-widest rounded-lg py-3 disabled:opacity-50"
            >
              {busy ? "SAVING…" : "SAVE AND CONTINUE"}
            </button>
          </form>
        )}

        {error && <p className="text-alert text-sm">{error}</p>}
      </div>
    </main>
  );
}
