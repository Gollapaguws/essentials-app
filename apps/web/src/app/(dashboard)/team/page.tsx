"use client";

import { useState } from "react";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";

type InviteRole = "promoter" | "venue_manager" | "door";

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin",
  promoter: "Promoter",
  venue_manager: "Venue manager",
  door: "Door staff",
  artist: "DJ",
  guest: "Guest",
};

/** Mirrors INVITE_ROLES on the API: no admin, no DJ or guest. */
const INVITE_ROLES: readonly InviteRole[] = ["promoter", "venue_manager", "door"];

const ROLE_HELP: Record<InviteRole, string> = {
  promoter: "Runs the workspace: nights, money and the team.",
  venue_manager: "Looks after the rooms and approves the nights booked there.",
  door: "Works the door on the night: guest list and check-in.",
};

interface Context {
  active: { id: string; name: string; slug: string; kind: string; role: string } | null;
}

interface Member {
  userId: string;
  email: string;
  name: string | null;
  role: string;
  platformRole: string;
  joinedAt: string;
}

interface MembersResponse {
  organisation: { id: string; name: string; slug: string; kind: string };
  members: Member[];
}

interface Invite {
  id: string;
  email: string;
  role: string;
  state: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  invitedByName?: string;
}

interface InvitesResponse {
  pending: Invite[];
  resolved: Invite[];
}

interface CreatedInvite {
  invite: Invite;
  url: string;
  emailSent: boolean;
}

const field = "bg-bg border border-line rounded-lg px-3 py-2 text-sm outline-none focus:border-neon";

/** Whole days from now until `date`; negative once it has passed. */
function daysUntil(date: string): number {
  return Math.ceil((new Date(date).getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

/** Owner: who is in this workspace, and who has been invited but has not joined. */
export default function Team() {
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";

  const context = useResource<Context>("/platform/context");
  const orgId = context.data?.active?.id ?? null;

  const members = useResource<MembersResponse>(
    orgId && !isAdmin ? `/platform/organisations/${orgId}/members` : null,
  );
  const invites = useResource<InvitesResponse>(
    orgId && !isAdmin ? `/platform/organisations/${orgId}/invites` : null,
  );

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("door");
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Shown once, because mail can be down and the link has to reach the person.
  const [handOff, setHandOff] = useState<{ email: string; url: string; emailSent: boolean } | null>(
    null,
  );

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setSending(true);
    setError(null);
    setNotice(null);
    setHandOff(null);
    try {
      const created = await api.post<CreatedInvite>(`/platform/organisations/${orgId}/invites`, {
        email: email.trim(),
        role,
      });
      setHandOff({ email: created.invite.email, url: created.url, emailSent: created.emailSent });
      setEmail("");
      invites.reload();
    } catch (err) {
      setError(errorMessage(err) ?? "Could not send the invite.");
    } finally {
      setSending(false);
    }
  };

  const resend = async (row: Invite) => {
    if (!orgId) return;
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    setHandOff(null);
    try {
      const created = await api.post<CreatedInvite>(
        `/platform/organisations/${orgId}/invites/${row.id}/resend`,
        {},
      );
      setHandOff({ email: created.invite.email, url: created.url, emailSent: created.emailSent });
      invites.reload();
    } catch (err) {
      setError(errorMessage(err) ?? "Could not resend the invite.");
    } finally {
      setBusyId(null);
    }
  };

  const revoke = async (row: Invite) => {
    if (!orgId) return;
    if (!window.confirm(`Cancel the invite for ${row.email}? The link stops working at once.`)) {
      return;
    }
    setBusyId(row.id);
    setError(null);
    setNotice(null);
    try {
      await api.del(`/platform/organisations/${orgId}/invites/${row.id}`);
      setNotice(`Invite for ${row.email} cancelled.`);
      invites.reload();
    } catch (err) {
      setError(errorMessage(err) ?? "Could not cancel the invite.");
    } finally {
      setBusyId(null);
    }
  };

  if (isAdmin) {
    return (
      <>
        <TopNav />
        <main className="max-w-4xl mx-auto px-6 py-10 space-y-2">
          <h1 className="text-2xl font-black tracking-wide">TEAM</h1>
          <p className="text-muted text-sm">
            Pick a workspace under Workspaces to see and manage its team.
          </p>
        </main>
      </>
    );
  }

  const workspace = context.data?.active ?? null;
  const canManage = workspace?.role === "promoter";

  return (
    <>
      <TopNav />
      <main className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-black tracking-wide">TEAM</h1>
          <p className="text-muted text-xs mt-1">
            {workspace ? workspace.name : "Your workspace"} — who works here, and who has an invite
            waiting.
          </p>
        </div>

        {(context.error ?? members.error ?? invites.error) && (
          <p role="alert" className="text-alert text-sm">
            {context.error ?? members.error ?? invites.error}
          </p>
        )}

        {!context.data && !context.error && <p className="text-muted text-sm">Loading…</p>}

        {context.data && !workspace && (
          <p className="text-muted text-sm">
            This account has no workspace yet. Open the dashboard once and one is created for you.
          </p>
        )}

        {workspace && !canManage && (
          <p className="text-muted text-sm">
            Only the workspace owner can invite people. Ask them to add you to the team.
          </p>
        )}

        {workspace && canManage && (
          <section className="border border-line rounded-xl p-4 space-y-3">
            <div>
              <h2 className="text-sm font-bold text-neon uppercase tracking-wider">Invite someone</h2>
              <p className="text-muted text-xs mt-1">
                They get a link by email that works for 7 days. They sign in with that address, then
                join — no password to pass on.
              </p>
            </div>
            <form onSubmit={invite} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] uppercase tracking-widest text-muted">Email</span>
                <input
                  type="email"
                  required
                  className={field}
                  placeholder="sam@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] uppercase tracking-widest text-muted">Role</span>
                <select
                  className={field}
                  value={role}
                  onChange={(e) => setRole(e.target.value as InviteRole)}
                >
                  {INVITE_ROLES.map((option) => (
                    <option key={option} value={option}>
                      {ROLE_LABEL[option]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                disabled={sending || !email.includes("@")}
                className="bg-neon text-bg font-black rounded-lg px-3 py-2 text-xs tracking-widest disabled:opacity-50"
              >
                {sending ? "SENDING…" : "SEND INVITE"}
              </button>
            </form>
            <p className="text-muted text-[11px]">{ROLE_HELP[role]}</p>
          </section>
        )}

        {handOff && (
          <div className="border border-neon/40 rounded-lg p-3 space-y-1">
            <p className="text-neon text-sm">
              {handOff.emailSent
                ? `Invite emailed to ${handOff.email}.`
                : `Mail is not configured, so pass this link to ${handOff.email} yourself:`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="bg-bg border border-line rounded px-2 py-1 text-xs break-all">
                {handOff.url}
              </code>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(handOff.url)}
                className="text-[11px] tracking-widest text-muted hover:text-neon"
              >
                COPY
              </button>
            </div>
            <p className="text-muted text-[11px]">
              This link is shown once. Resending makes a new one and the old link stops working.
            </p>
          </div>
        )}

        {notice && <p className="text-neon text-sm">{notice}</p>}
        {error && (
          <p role="alert" className="text-alert text-sm">
            {error}
          </p>
        )}

        <section className="border border-line rounded-xl overflow-x-auto">
          <h2 className="text-sm font-bold text-neon uppercase tracking-wider px-4 py-3 border-b border-line">
            Waiting on a reply
          </h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-widest text-muted border-b border-line">
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Expires</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(invites.data?.pending ?? []).map((row) => (
                <tr key={row.id} className="border-t border-line">
                  <td className="px-4 py-3">
                    <p className="font-bold break-all">{row.email}</p>
                    {row.invitedByName && (
                      <p className="text-muted text-[11px]">invited by {row.invitedByName}</p>
                    )}
                  </td>
                  <td className="px-4 py-3">{ROLE_LABEL[row.role] ?? row.role}</td>
                  <td className="px-4 py-3 text-muted text-xs">
                    in {daysUntil(row.expiresAt)} day{daysUntil(row.expiresAt) === 1 ? "" : "s"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={busyId === row.id}
                        onClick={() => void resend(row)}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-bold tracking-widest border border-line text-fg hover:border-neon hover:text-neon disabled:opacity-40"
                      >
                        RESEND
                      </button>
                      <button
                        disabled={busyId === row.id}
                        onClick={() => void revoke(row)}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-bold tracking-widest border border-alert/50 text-alert hover:bg-alert/10 disabled:opacity-40"
                      >
                        CANCEL
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {invites.data && invites.data.pending.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted text-sm">
                    No one is waiting to join. Use the invite form above to add the person who runs the
                    door.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="border border-line rounded-xl overflow-x-auto">
          <h2 className="text-sm font-bold text-neon uppercase tracking-wider px-4 py-3 border-b border-line">
            In the workspace
          </h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-widest text-muted border-b border-line">
                <th className="px-4 py-3">Person</th>
                <th className="px-4 py-3">Role here</th>
                <th className="px-4 py-3">Joined</th>
              </tr>
            </thead>
            <tbody>
              {(members.data?.members ?? []).map((row) => (
                <tr key={row.userId} className="border-t border-line">
                  <td className="px-4 py-3">
                    <p className="font-bold">{row.name ?? row.email.split("@")[0]}</p>
                    <p className="text-muted text-xs break-all">{row.email}</p>
                  </td>
                  <td className="px-4 py-3">{ROLE_LABEL[row.role] ?? row.role}</td>
                  <td className="px-4 py-3 text-muted text-xs">
                    {new Date(row.joinedAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
