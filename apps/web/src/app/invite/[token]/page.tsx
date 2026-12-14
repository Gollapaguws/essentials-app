"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api, ApiError } from "@essentials/api-client";
import { useAuth } from "@/components/AuthProvider";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";

interface Preview {
  id: string;
  state: "pending";
  organisation: { name: string; slug: string };
  role: string;
  /** Already masked by the API: the full address is never sent to this page. */
  email: string;
  invitedBy: string;
  expiresAt: string;
}

interface Accepted {
  alreadyMember: boolean;
  role: string;
  organisation: { id: string; name: string; slug: string };
  activeOrgId: string;
}

const ROLE_LABEL: Record<string, string> = {
  promoter: "promoter",
  venue_manager: "venue manager",
  door: "door staff",
};

/**
 * The invite page. It sits outside the dashboard layout on purpose: that layout
 * bounces signed-out visitors to the sign-in form and would lose the token.
 */
export default function InvitePage() {
  const params = useParams<{ token: string }>();
  const token = Array.isArray(params?.token) ? params.token[0] : params?.token;
  const { me, loading } = useAuth();
  const preview = useResource<Preview>(token ? `/platform/invites/${encodeURIComponent(token)}` : null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<Accepted | null>(null);

  const accept = async () => {
    if (!preview.data) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<Accepted>(`/platform/invites/${preview.data.id}/accept`, {});
      setJoined(result);
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        preview.reload();
        return;
      }
      setError(errorMessage(err) ?? "Could not join the workspace.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid place-items-center px-6 py-10">
      <div className="w-full max-w-md border border-line bg-surface rounded-2xl p-8">
        <p className="font-display text-neon text-2xl tracking-[0.18em]">SONUS</p>

        {joined ? (
          <div className="mt-4 space-y-4">
            <h1 className="text-xl font-black tracking-wide">YOU&apos;RE IN</h1>
            <p className="text-sm text-muted">
              {joined.alreadyMember ? "You are already on the team at " : "You joined "}
              <span className="text-fg font-bold">{joined.organisation.name}</span> as a{" "}
              {ROLE_LABEL[joined.role] ?? joined.role}.
            </p>
            <Link
              href="/"
              className="block w-full rounded-lg bg-neon px-4 py-3 text-center text-xs font-black tracking-[0.18em] text-bg"
            >
              OPEN WORKSPACE
            </Link>
          </div>
        ) : preview.error ? (
          <div className="mt-4 space-y-4">
            <h1 className="text-xl font-black tracking-wide">INVITE</h1>
            <p className="text-sm text-muted">{preview.error}</p>
            <p className="text-xs text-muted">
              The link may have expired, been cancelled, or already been used. Ask the workspace
              owner to send a new one.
            </p>
          </div>
        ) : !preview.data ? (
          <p className="mt-4 text-sm text-muted">Loading the invite…</p>
        ) : (
          <div className="mt-4 space-y-4">
            <h1 className="text-xl font-black tracking-wide">JOIN A WORKSPACE</h1>
            <p className="text-sm text-muted">
              <span className="text-fg font-bold">{preview.data.invitedBy}</span> invited you to{" "}
              <span className="text-fg font-bold">{preview.data.organisation.name}</span> as a{" "}
              {ROLE_LABEL[preview.data.role] ?? preview.data.role}.
            </p>
            <dl className="text-xs text-muted space-y-1">
              <div className="flex justify-between gap-4">
                <dt>Sent to</dt>
                <dd className="text-fg">{preview.data.email}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Expires</dt>
                <dd className="text-fg">
                  {new Date(preview.data.expiresAt).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </dd>
              </div>
            </dl>

            {error && (
              <p role="alert" className="text-alert text-sm">
                {error}
              </p>
            )}

            {loading ? (
              <p className="text-sm text-muted">Checking your sign-in…</p>
            ) : me ? (
              <div className="space-y-2">
                <button
                  onClick={() => void accept()}
                  disabled={busy}
                  className="w-full rounded-lg bg-neon px-4 py-3 text-xs font-black tracking-[0.18em] text-bg disabled:opacity-50"
                >
                  {busy ? "JOINING…" : `JOIN ${preview.data.organisation.name.toUpperCase()}`}
                </button>
                <p className="text-[11px] text-muted">
                  Signed in as {me.user.email}. This invite is for {preview.data.email} — if that is
                  not you, sign out and use the invited address.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token ?? ""}`)}`}
                  className="block w-full rounded-lg bg-neon px-4 py-3 text-center text-xs font-black tracking-[0.18em] text-bg"
                >
                  SIGN IN TO JOIN
                </Link>
                <p className="text-[11px] text-muted">
                  Sign in with the address this invite was sent to. You come back to this page to
                  join. No account yet? Create one with that address first.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
