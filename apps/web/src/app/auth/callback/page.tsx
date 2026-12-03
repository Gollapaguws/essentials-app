"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DASHBOARD_ROLES, landingPath } from "@essentials/auth";
import { isTransient, session } from "@/lib/session";

function CallbackInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const code = params.get("code");
  const type = params.get("type");
  // Depend on the strings, not on the params object: a new object per render
  // would re-run the exchange after every setError and hammer the API.
  const handled = useRef<string | null>(null);

  useEffect(() => {
    const key = `${code ?? ""}|${type ?? ""}`;
    if (handled.current === key) return;
    handled.current = key;

    if (!code) {
      setError("This link is incomplete or has expired.");
      return;
    }

    (async () => {
      try {
        await session.exchange(code);
      } catch {
        setError("This link has expired. Request a new one.");
        return;
      }

      // Recovery links sign the account in just to change the password: skip the
      // role gate and send them to the screen that owns that one job.
      if (type === "recovery") {
        router.replace("/auth/password?recovery=1");
        return;
      }

      try {
        // The exchange just succeeded, so the session exists; a throttled
        // identity read says nothing about it. Back off and retry instead of
        // stranding the user on this screen.
        let me = null;
        for (let attempt = 0; ; attempt++) {
          try {
            me = await session.me();
            break;
          } catch (error) {
            if (!isTransient(error) || attempt >= 2) throw error;
            await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
          }
        }
        if (!DASHBOARD_ROLES.includes(me.user.role ?? "guest")) {
          await session.logout().catch(() => undefined);
          setError("Dashboard is for DJs, promoters, venue managers and admins.");
          return;
        }
        router.replace(me.mfaRequired ? "/auth/mfa" : landingPath(me.user.role));
      } catch {
        setError("Signed in, but the dashboard could not be loaded. Try again in a moment.");
      }
    })();
  }, [code, type, router]);

  return (
    <main className="min-h-screen grid place-items-center px-6">
      <div className="text-center space-y-4">
        <h1 className="text-neon text-2xl font-black tracking-widest">SONUS</h1>
        {error ? (
          <>
            <p className="text-muted">{error}</p>
            <Link href="/" className="text-neon underline text-sm">
              Send a new link
            </Link>
          </>
        ) : (
          <p className="text-muted">Signing you in…</p>
        )}
      </div>
    </main>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={<main className="min-h-screen grid place-items-center">Loading…</main>}>
      <CallbackInner />
    </Suspense>
  );
}
