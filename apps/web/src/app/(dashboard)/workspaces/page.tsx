"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";

/** Mirrors MEMBER_ROLES on the API: admin is platform-wide and cannot be granted here. */
type MemberRole = "promoter" | "venue_manager" | "door" | "artist" | "guest";

const MEMBER_ROLES: readonly MemberRole[] = [
  "promoter",
  "venue_manager",
  "door",
  "artist",
  "guest",
];

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin",
  promoter: "Promoter",
  venue_manager: "Venue",
  door: "Door staff",
  artist: "DJ",
  guest: "Guest",
};

const KIND_LABEL: Record<string, string> = {
  platform: "Platform",
  promoter: "Promoter",
  venue: "Venue",
  artist: "Artist",
};

interface Workspace {
  id: string;
  name: string;
  slug: string;
  kind: string;
  _count: { members: number; events: number; venues: number };
}

interface WorkspaceContents {
  organisation: { id: string; name: string; slug: string; kind: string };
  counts: {
    members: number;
    events: number;
    venues: number;
    bookings: number;
    invoices: number;
    promotions: number;
    socialPosts: number;
  };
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

interface PartnerApplication {
  id: string;
  businessName: string;
  contactName: string;
  email: string;
  phone: string | null;
  location: string | null;
  links: string | null;
  about: string;
  createdAt: string;
}

interface DecideResult {
  application: PartnerApplication & { status: string; organisationId: string | null };
  organisation: { id: string; name: string; slug: string } | null;
  provisioned: { email: string; temporaryPassword: string } | null;
  attached: boolean;
}

const field = "bg-bg border border-line rounded-lg px-3 py-2 text-sm outline-none focus:border-neon";

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * Admin: the role each person holds inside one workspace.
 *
 * This is deliberately separate from the account's platform role. Changing a
 * membership here changes what that person may do in this workspace only, and
 * an admin stays admin everywhere regardless of the membership row.
 */
export default function WorkspaceRoles() {
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";

  const list = useResource<Workspace[]>(isAdmin ? "/platform/organisations" : null);
  const workspaces = list.data ?? [];

  const [orgId, setOrgId] = useState("");
  const [draft, setDraft] = useState<Record<string, MemberRole>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [addEmail, setAddEmail] = useState("");
  const [addRole, setAddRole] = useState<MemberRole>("guest");
  const [adding, setAdding] = useState(false);
  const [createName, setCreateName] = useState("");
  const [creating, setCreating] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [provisioned, setProvisioned] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Deleting a workspace destroys everything inside it, so it takes a typed
  // name and a second look at what goes, not a single click.
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [contents, setContents] = useState<WorkspaceContents | null>(null);
  const [contentsError, setContentsError] = useState<string | null>(null);

  // Default to the first workspace, but never overwrite a choice already made.
  useEffect(() => {
    if (!orgId && workspaces[0]) setOrgId(workspaces[0].id);
  }, [orgId, workspaces]);

  const membersSource = useResource<MembersResponse>(
    isAdmin && orgId ? `/platform/organisations/${encodeURIComponent(orgId)}/members` : null,
  );

  const applicationsSource = useResource<PartnerApplication[]>(
    isAdmin ? "/site/partner-applications?status=pending" : null,
  );
  const applications = applicationsSource.data ?? [];

  // A different workspace is a different set of unsaved choices. The notice is
  // not cleared here: creating, approving or deleting a workspace ends by
  // selecting it, and the confirmation is written after that selection. It is
  // cleared when the admin picks another workspace by hand instead.
  useEffect(() => {
    setDraft({});
    setPendingRemoval(null);
    setError(null);
    setDeleteOpen(false);
    setDeleteConfirm("");
    setDeleteError(null);
    setContents(null);
    setContentsError(null);
  }, [orgId]);

  const changeWorkspace = (nextOrgId: string) => {
    setNotice(null);
    setOrgId(nextOrgId);
  };

  const workspace = workspaces.find((ws) => ws.id === orgId) ?? null;
  const members = membersSource.data?.members ?? [];
  const pageError = error ?? list.error ?? membersSource.error ?? applicationsSource.error;
  const loading = list.loading || membersSource.loading;

  const save = async (member: Member) => {
    const role = draft[member.userId];
    if (!role || role === member.role) return;

    setBusyId(member.userId);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.patch<Member>(
        `/platform/organisations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(member.userId)}`,
        { role },
      );
      membersSource.setData((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((row) => (row.userId === updated.userId ? updated : row)),
            }
          : prev,
      );
      setDraft((prev) => {
        const next = { ...prev };
        delete next[member.userId];
        return next;
      });
      setNotice(
        `${updated.email} is now ${ROLE_LABEL[updated.role] ?? updated.role} in ${
          workspace?.name ?? "this workspace"
        }. Their account role is unchanged.`,
      );
    } catch (err) {
      setError(errorMessage(err) ?? "Could not change the role.");
    } finally {
      setBusyId(null);
    }
  };

  const addMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!orgId || !addEmail.trim()) return;

    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const added = await api.post<{ user: { id: string; email: string } }>(
        `/platform/organisations/${encodeURIComponent(orgId)}/members`,
        { email: addEmail.trim(), role: addRole },
      );
      // The add route returns the membership, not the member view the table
      // renders, so refetch instead of guessing at the shape.
      membersSource.reload();
      list.reload();
      setAddEmail("");
      setAddRole("guest");
      setNotice(
        `${added.user.email} was added to ${workspace?.name ?? "this workspace"} as ${
          ROLE_LABEL[addRole] ?? addRole
        }.`,
      );
    } catch (err) {
      setError(errorMessage(err) ?? "Could not add that account.");
    } finally {
      setAdding(false);
    }
  };

  /** A workspace starts empty: the slug is derived from the name, then the
   * promoter's existing account is attached with the form below. Client
   * promoters are provisioned on the Users screen instead, which creates the
   * account and its workspace together. */
  const createWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    const name = createName.trim();
    if (!name) return;

    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      // The create route returns the summary without member/event counts, so only
      // take what it carries; the list refetch fills in the rest.
      const created = await api.post<{ id: string; name: string }>(
        "/platform/organisations",
        { name },
      );
      list.reload();
      setOrgId(created.id);
      setCreateName("");
      setNotice(`Workspace “${created.name}” is ready. Add the owner's account below.`);
    } catch (err) {
      setError(errorMessage(err) ?? "Could not create that workspace.");
    } finally {
      setCreating(false);
    }
  };

  /** Approve creates the workspace (and the promoter login when the address is
   * new); reject just records the decision. Either way the card leaves the
   * queue, and an approval selects the new workspace below. */
  const decide = async (application: PartnerApplication, decision: "approve" | "reject") => {
    setDecidingId(application.id);
    setError(null);
    setNotice(null);
    setProvisioned(null);
    try {
      const result = await api.patch<DecideResult>(
        `/site/partner-applications/${encodeURIComponent(application.id)}`,
        { decision },
      );
      applicationsSource.setData((prev) => (prev ?? []).filter((row) => row.id !== application.id));
      if (decision === "approve" && result.organisation) {
        list.reload();
        setOrgId(result.organisation.id);
        if (result.provisioned) {
          setProvisioned({
            email: result.provisioned.email,
            password: result.provisioned.temporaryPassword,
          });
        }
        setNotice(
          `Workspace “${result.organisation.name}” is ready for ${application.contactName} ` +
            `(${application.email}).` +
            (result.attached
              ? ""
              : " Their account has another role, so it was not attached — add them from Users first."),
        );
      } else {
        setNotice(`Application from ${application.businessName} was rejected.`);
      }
    } catch (err) {
      setError(errorMessage(err) ?? "Could not decide that application.");
    } finally {
      setDecidingId(null);
    }
  };

  /** Show the blast radius before the admin commits to it. */
  const openDelete = async () => {
    if (!orgId) return;
    setDeleteOpen(true);
    setDeleteConfirm("");
    setDeleteError(null);
    setContents(null);
    setContentsError(null);
    try {
      setContents(
        await api.get<WorkspaceContents>(
          `/platform/organisations/${encodeURIComponent(orgId)}/contents`,
        ),
      );
    } catch (err) {
      setContentsError(errorMessage(err) ?? "Could not count what this workspace holds.");
    }
  };

  const deleteWorkspace = async () => {
    if (!workspace) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.del<{ name: string; deleted: WorkspaceContents["counts"] }>(
        `/platform/organisations/${encodeURIComponent(workspace.id)}?confirm=${encodeURIComponent(
          workspace.name,
        )}`,
      );
      list.setData((prev) => (prev ?? []).filter((row) => row.id !== workspace.id));
      setOrgId("");
      setDeleteOpen(false);
      setNotice(
        `Workspace “${result.name}” was deleted with ${result.deleted.events} event${
          result.deleted.events === 1 ? "" : "s"
        }, ${result.deleted.venues} venue${result.deleted.venues === 1 ? "" : "s"} and ${
          result.deleted.members
        } membership${result.deleted.members === 1 ? "" : "s"}.`,
      );
    } catch (err) {
      setDeleteError(errorMessage(err) ?? "Could not delete that workspace.");
    } finally {
      setDeleting(false);
    }
  };

  const removeMember = async (member: Member) => {
    setBusyId(member.userId);
    setError(null);
    setNotice(null);
    try {
      await api.del(`/platform/organisations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(member.userId)}`);
      membersSource.setData((prev) =>
        prev ? { ...prev, members: prev.members.filter((row) => row.userId !== member.userId) } : prev,
      );
      list.reload();
      setPendingRemoval(null);
      setNotice(`${member.email} was removed from ${workspace?.name ?? "this workspace"}.`);
    } catch (err) {
      setError(errorMessage(err) ?? "Could not remove that member.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <TopNav />
      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-black tracking-wide">WORKSPACES</h1>
          <p className="text-muted text-xs mt-1 max-w-3xl">
            Create a workspace for a client, add an existing account to it, change the role it
            holds there, or remove it. None of this changes the account's role or its access to any
            other workspace; platform admins are not limited by a workspace role. Each workspace
            owns its own artists, venues, door staff and events — deleting one takes all of those
            with it.
          </p>
        </div>

        {!isAdmin && me && <p className="text-muted text-sm">Admins only.</p>}

        {isAdmin && (
          <section className="border border-line rounded-xl p-4 space-y-3">
            <p className="text-xs uppercase tracking-widest text-muted">
              Partner applications{applications.length > 0 ? ` (${applications.length})` : ""}
            </p>
            {applicationsSource.loading ? (
              <p className="text-muted text-xs">Loading applications…</p>
            ) : applications.length === 0 ? (
              <p className="text-muted text-xs">No pending applications.</p>
            ) : (
              <ul className="space-y-3">
                {applications.map((application) => (
                  <li key={application.id} className="border border-line rounded-lg p-3 space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-bold text-sm">{application.businessName}</p>
                      <p className="text-muted text-[11px]">
                        applied {new Date(application.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <p className="text-xs text-muted">
                      {application.contactName} · {application.email}
                      {application.phone ? ` · ${application.phone}` : ""}
                      {application.location ? ` · ${application.location}` : ""}
                    </p>
                    {application.links && (
                      <p className="text-xs text-muted break-all">Links: {application.links}</p>
                    )}
                    <p className="text-sm">{application.about}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        disabled={decidingId === application.id}
                        onClick={() => void decide(application, "approve")}
                        className="bg-neon text-bg font-black rounded-lg px-3 py-1.5 text-[11px] tracking-widest disabled:opacity-40"
                      >
                        {decidingId === application.id ? "WORKING…" : "YES — CREATE"}
                      </button>
                      <button
                        disabled={decidingId === application.id}
                        onClick={() => void decide(application, "reject")}
                        className="border border-line rounded-lg px-3 py-1.5 text-[11px] tracking-widest text-muted hover:text-alert disabled:opacity-40"
                      >
                        NO
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {provisioned && (
              <div className="border border-neon/40 rounded-lg p-3">
                <p className="text-neon text-sm">Login ready for {provisioned.email}.</p>
                <p className="text-muted text-xs mt-1">
                  Temporary password — shown once, passed on by you, changed by them at first sign-in:
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <code className="bg-bg border border-line rounded px-2 py-1 text-sm">
                    {provisioned.password}
                  </code>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard.writeText(provisioned.password)}
                    className="text-[11px] tracking-widest text-muted hover:text-neon"
                  >
                    COPY
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {isAdmin && (
          <form onSubmit={createWorkspace} className="border border-line rounded-xl p-4 space-y-3">
            <p className="text-xs uppercase tracking-widest text-muted">Create a workspace</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-muted">
                Name
                <input
                  className={`${field} mt-1 block w-64`}
                  placeholder="Nightshift Presents"
                  value={createName}
                  maxLength={80}
                  onChange={(e) => setCreateName(e.target.value)}
                  disabled={creating}
                />
              </label>
              <button
                type="submit"
                disabled={creating || !createName.trim()}
                className="bg-neon text-bg font-black rounded-lg px-3 py-2 text-[11px] tracking-widest disabled:opacity-40"
              >
                {creating ? "CREATING…" : "CREATE WORKSPACE"}
              </button>
            </div>
            <p className="text-muted text-[11px]">
              The address slug is derived from the name. A new workspace starts empty — select it
              below and add the owner's existing account.
            </p>
          </form>
        )}

        {isAdmin && (
          <label className="text-xs text-muted block">
            Workspace
            <select
              className={`${field} mt-1 block min-w-64`}
              value={orgId}
              onChange={(e) => changeWorkspace(e.target.value)}
              disabled={!workspaces.length}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name} · {KIND_LABEL[ws.kind] ?? ws.kind}
                </option>
              ))}
              {!workspaces.length && <option value="">No workspaces yet</option>}
            </select>
          </label>
        )}

        {workspace && (
          <p className="text-muted text-xs">
            <span className="font-mono">{workspace.slug}</span> · {workspace._count.members} member
            {workspace._count.members === 1 ? "" : "s"} · {workspace._count.events} event
            {workspace._count.events === 1 ? "" : "s"} · {workspace._count.venues} venue
            {workspace._count.venues === 1 ? "" : "s"} ·{" "}
            <Link href={`/workspaces/${workspace.id}`} className="text-neon underline">
              View artists, venues, door staff, events and invoices
            </Link>
          </p>
        )}

        {isAdmin && workspace && (
          <form onSubmit={addMember} className="border border-line rounded-xl p-4 space-y-3">
            <p className="text-xs uppercase tracking-widest text-muted">Add an existing account</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-muted">
                Email
                <input
                  type="email"
                  required
                  className={`${field} mt-1 block w-64`}
                  placeholder="person@example.com"
                  value={addEmail}
                  onChange={(e) => setAddEmail(e.target.value)}
                  disabled={adding}
                />
              </label>
              <label className="text-xs text-muted">
                Workspace role
                <select
                  className={`${field} mt-1 block`}
                  value={addRole}
                  onChange={(e) => setAddRole(e.target.value as MemberRole)}
                  disabled={adding}
                >
                  {MEMBER_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABEL[role]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                disabled={adding || !addEmail.trim()}
                className="bg-neon text-bg font-black rounded-lg px-3 py-2 text-[11px] tracking-widest disabled:opacity-40"
              >
                {adding ? "ADDING…" : "ADD MEMBER"}
              </button>
            </div>
            <p className="text-muted text-[11px]">
              The account must already exist; create it on the Users screen first. Adding someone who
              is already a member changes only their workspace role.
            </p>
          </form>
        )}

        {notice && <p className="text-neon text-sm">{notice}</p>}
        {pageError && (
          <p role="alert" className="text-alert text-sm">
            {pageError}
          </p>
        )}
        {loading && isAdmin && <p className="text-muted text-xs">Loading workspaces and members…</p>}

        {isAdmin && !list.loading && (
          <div className="border border-line rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-muted uppercase text-xs">
                <tr>
                  <th className="text-left px-4 py-3">Member</th>
                  <th className="text-left px-4 py-3">Account role</th>
                  <th className="text-left px-4 py-3">Workspace role</th>
                  <th className="text-right px-4 py-3">&nbsp;</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const current: MemberRole | undefined = MEMBER_ROLES.includes(
                    member.role as MemberRole,
                  )
                    ? (member.role as MemberRole)
                    : undefined;
                  const value = draft[member.userId] ?? current ?? "";
                  const changed = Boolean(draft[member.userId]) && draft[member.userId] !== current;
                  const platformAdmin = member.platformRole === "admin";
                  return (
                    <tr key={member.userId} className="border-t border-line align-top">
                      <td className="px-4 py-3">
                        <p className="font-bold">{member.name ?? member.email.split("@")[0]}</p>
                        <p className="text-muted text-xs">{member.email}</p>
                        <p className="text-muted text-[11px] mt-0.5">
                          joined {new Date(member.joinedAt).toLocaleDateString()}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {ROLE_LABEL[member.platformRole] ?? member.platformRole}
                      </td>
                      <td className="px-4 py-3">
                        {platformAdmin ? (
                          <span className="text-warn text-xs">
                            Admin — platform-wide
                            <span className="block text-muted text-[11px] mt-0.5">
                              A workspace role cannot limit this account.
                            </span>
                          </span>
                        ) : (
                          <select
                            className={field}
                            aria-label={`Workspace role for ${member.email}`}
                            value={value}
                            disabled={busyId === member.userId}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                [member.userId]: e.target.value as MemberRole,
                              }))
                            }
                          >
                            {!current && (
                              <option value="" disabled>
                                Choose a role
                              </option>
                            )}
                            {MEMBER_ROLES.map((role) => (
                              <option key={role} value={role}>
                                {ROLE_LABEL[role]}
                              </option>
                            ))}
                          </select>
                        )}
                        {draft[member.userId] && current && draft[member.userId] !== current && (
                          <span className="block text-[11px] text-warn mt-1">
                            was {ROLE_LABEL[current] ?? current}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {!platformAdmin &&
                          (pendingRemoval === member.userId ? (
                            <span className="inline-flex items-center gap-2">
                              <span className="text-warn text-[11px]">Remove from this workspace?</span>
                              <button
                                disabled={busyId === member.userId}
                                onClick={() => void removeMember(member)}
                                className="bg-alert text-bg font-black rounded-lg px-3 py-1.5 text-[11px] tracking-widest disabled:opacity-40"
                              >
                                {busyId === member.userId ? "REMOVING…" : "REMOVE"}
                              </button>
                              <button
                                disabled={busyId === member.userId}
                                onClick={() => setPendingRemoval(null)}
                                className="border border-line rounded-lg px-3 py-1.5 text-[11px] tracking-widest text-muted"
                              >
                                KEEP
                              </button>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-2">
                              <button
                                disabled={!changed || busyId === member.userId}
                                onClick={() => void save(member)}
                                className="bg-neon text-bg font-black rounded-lg px-3 py-1.5 text-[11px] tracking-widest disabled:opacity-40"
                              >
                                {busyId === member.userId ? "SAVING…" : "SAVE"}
                              </button>
                              <button
                                disabled={busyId === member.userId}
                                onClick={() => setPendingRemoval(member.userId)}
                                className="border border-line rounded-lg px-3 py-1.5 text-[11px] tracking-widest text-muted hover:text-alert"
                              >
                                REMOVE
                              </button>
                            </span>
                          ))}
                      </td>
                    </tr>
                  );
                })}
                {!members.length && !membersSource.loading && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted text-xs">
                      {orgId
                        ? "This workspace has no members."
                        : "No workspaces yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {isAdmin && workspace && workspace.kind === "platform" && (
          <p className="text-muted text-xs">
            “{workspace.name}” is the platform workspace. It holds admin access and unowned
            data, so it cannot be deleted.
          </p>
        )}

        {isAdmin && workspace && workspace.kind !== "platform" && (
          <section className="border border-alert/40 rounded-xl p-4 space-y-3">
            <p className="text-xs uppercase tracking-widest text-alert">Delete workspace</p>
            <p className="text-sm">
              Everything “{workspace.name}” owns goes with it: its events, venues, artist and
              door bookings, invoices, promotions and social posts. Accounts stay — they just
              lose this workspace.
            </p>
            {!deleteOpen ? (
              <button
                type="button"
                onClick={() => void openDelete()}
                className="border border-alert rounded-lg px-3 py-2 text-[11px] tracking-widest text-alert hover:bg-alert hover:text-bg"
              >
                DELETE WORKSPACE
              </button>
            ) : (
              <div className="border border-line rounded-lg p-3 space-y-3">
                {contentsError ? (
                  <p role="alert" className="text-alert text-xs">
                    {contentsError}
                  </p>
                ) : !contents ? (
                  <p className="text-muted text-xs">Counting what this workspace holds…</p>
                ) : (
                  <ul className="text-xs text-muted grid grid-cols-2 sm:grid-cols-3 gap-1">
                    <li>{plural(contents.counts.events, "event", "events")}</li>
                    <li>{plural(contents.counts.venues, "venue", "venues")}</li>
                    <li>{plural(contents.counts.members, "member", "members")}</li>
                    <li>{plural(contents.counts.bookings, "booking", "bookings")}</li>
                    <li>{plural(contents.counts.invoices, "invoice", "invoices")}</li>
                    <li>{plural(contents.counts.promotions, "promotion", "promotions")}</li>
                    <li>{plural(contents.counts.socialPosts, "social post", "social posts")}</li>
                  </ul>
                )}
                {deleteError && (
                  <p role="alert" className="text-alert text-xs">
                    {deleteError}
                  </p>
                )}
                <label className="text-xs text-muted block">
                  Type <span className="text-alert font-bold">{workspace.name}</span> to confirm
                  <input
                    className={`${field} mt-1 block w-72`}
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    disabled={deleting}
                    autoComplete="off"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      deleting || deleteConfirm.trim() !== workspace.name || !contents
                    }
                    onClick={() => void deleteWorkspace()}
                    className="bg-alert text-bg font-black rounded-lg px-3 py-2 text-[11px] tracking-widest disabled:opacity-40"
                  >
                    {deleting ? "DELETING…" : "DELETE FOR GOOD"}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => {
                      setDeleteOpen(false);
                      setDeleteConfirm("");
                    }}
                    className="border border-line rounded-lg px-3 py-2 text-[11px] tracking-widest text-muted"
                  >
                    CANCEL
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {isAdmin && workspace && (
          <p className="text-muted text-xs">
            A person&apos;s account role is changed on the{" "}
            <Link href="/users" className="text-neon underline">
              Users
            </Link>{" "}
            screen. That realigns every workspace they belong to; set the per-workspace roles again
            here afterwards.
          </p>
        )}
      </main>
    </>
  );
}
