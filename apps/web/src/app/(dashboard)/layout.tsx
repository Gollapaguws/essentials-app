"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DASHBOARD_ROLES, landingPath } from "@essentials/auth";
import { useAuth } from "@/components/AuthProvider";
import { WhatsNew } from "@/components/WhatsNew";
import { CommandPalette } from "@/components/CommandPalette";

/**
 * Guard only — each dashboard page renders its own <TopNav />, so mounting one
 * here would duplicate it.
 */
export default function DashboardLayout({ children }: { children: import("react").ReactNode }) {
  const { authenticated, me, loading, status, refresh } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (loading) return;
    // Only a confirmed "no session" bounces to the sign-in form. A throttled
    // or failed identity call keeps the last known session (or waits for a
    // retry) instead of throwing a signed-in user back to /login.
    if (status === "signed-out") {
      router.replace("/login");
      return;
    }
    if (!me) return; // /auth/me still in flight, failed transiently, or unreachable
    // Two-step comes before a forced password change: an aal1 session cannot
    // change its password while a factor exists.
    if (me.mfaRequired) {
      router.replace("/auth/mfa");
      return;
    }
    // First sign-in for a new address: no dashboard until it picks a password.
    if (me.mustResetPassword) {
      router.replace("/auth/password");
      return;
    }
    if (!DASHBOARD_ROLES.includes(me.user.role ?? "guest")) {
      router.replace("/");
      return;
    }
    // `/` is the promoter analytics home. Other roles own other pages, so send
    // them there before that page renders and 403s. (Paths here exclude the
    // `/dashboard` base path — Next strips it from `usePathname`.)
    if (pathname === "/" && me.user.role !== "promoter" && me.user.role !== "admin") {
      router.replace(landingPath(me.user.role));
    }
  }, [loading, authenticated, me, status, router, pathname]);

  if (loading || (status === "signed-in" && !me)) {
    return (
      <main className="min-h-screen grid place-items-center">
        <p className="text-muted text-sm tracking-widest">LOADING…</p>
      </main>
    );
  }

  // The identity call failed but the session may be fine (throttled, offline):
  // offer a retry instead of bouncing to the sign-in form.
  if (status === "unreachable" && !me) {
    return (
      <main className="min-h-screen grid place-items-center px-6">
        <div className="w-full max-w-md border border-line bg-surface rounded-2xl p-8 text-center">
          <h1 className="font-display text-neon text-3xl tracking-[0.18em]">SONUS</h1>
          <p className="mt-4 text-sm text-muted">
            The dashboard could not be reached just now. Your sign-in is still valid — try again.
          </p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="mt-6 w-full rounded-lg border border-neon/60 bg-neon/10 px-4 py-3 text-xs font-black tracking-[0.18em] text-neon transition hover:border-neon hover:bg-neon/15"
          >
            TRY AGAIN
          </button>
          <p className="mt-4 text-xs text-muted">
            <a className="underline hover:opacity-80" href="/login">
              Sign in as someone else
            </a>
          </p>
        </div>
      </main>
    );
  }

  if (!authenticated) return null;

  return (
    <div className="console-shell">
      <div className="min-h-screen lg:pl-[17rem]">{children}</div>
      <WhatsNew />
      <CommandPalette />
    </div>
  );
}
