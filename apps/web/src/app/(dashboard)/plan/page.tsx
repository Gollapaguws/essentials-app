"use client";

import { useEffect, useState } from "react";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";

interface UsageRow {
  metric: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  /** An administrator's override replaced the plan's limit. */
  overridden: boolean;
}

interface QuotaOverrideRow {
  metric: string;
  limit: number;
  note: string | null;
}

interface Summary {
  organisation: { id: string; name: string; slug: string; kind: string; hub: string | null } | null;
  subscription: {
    status: string;
    provider: string | null;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  plan: { key: string; name: string; priceZar: number; entitlements: Record<string, number> } | null;
  period: { start: string; end: string };
  usage: UsageRow[];
  overrides: QuotaOverrideRow[];
}

interface Workspace extends Summary {
  members: number;
}

interface Overview {
  workspaces: Workspace[];
  generatedAt: string;
}

interface PlanRow {
  id: string;
  key: string;
  name: string;
  priceZar: number;
  entitlements: Record<string, number>;
  hub: { slug: string; name: string };
}

const METRIC_LABEL: Record<string, string> = {
  "email.sends": "email sends",
  "email.contacts": "contacts",
  "social.publishes": "social posts",
  "social.accounts": "social accounts",
  "viewing.sessions": "viewing sessions",
};

const KIND_LABEL: Record<string, string> = {
  platform: "Platform",
  promoter: "Promoter",
  venue: "Venue",
  artist: "Artist",
};

const STATUS_CLASS: Record<string, string> = {
  active: "text-neon",
  trialing: "text-warn",
  past_due: "text-alert",
  cancelled: "text-muted",
};

const metricLabel = (metric: string) => METRIC_LABEL[metric] ?? metric.replace(/[._]/g, " ");
const rand = (cents: number) => (cents === 0 ? "Free" : `R${(cents / 100).toLocaleString("en-ZA")}`);
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** A meter is only alarming near its limit; an unlimited metric has no bar worth drawing. */
function barClass(used: number, limit: number | null): string {
  if (limit === null || limit <= 0) return "bg-line";
  const share = used / limit;
  if (share >= 1) return "bg-red-500";
  if (share >= 0.8) return "bg-yellow-400";
  return "bg-neon";
}

function UsageCell({ rows }: { rows: UsageRow[] }) {
  if (!rows.length) return <span className="text-muted text-xs">No metered use yet</span>;
  return (
    <div className="space-y-1.5 min-w-40">
      {rows.map((row) => (
        <div key={row.metric}>
          <div className="flex justify-between gap-3 text-xs">
            <span className="text-muted">
              {metricLabel(row.metric)}
              {row.overridden && (
                <span className="ml-1 text-[9px] uppercase tracking-wide border border-line rounded px-1 text-warn">
                  override
                </span>
              )}
            </span>
            <span className="text-muted font-mono">
              {row.used}
              {row.limit === null ? "" : ` / ${row.limit}`}
            </span>
          </div>
          {row.limit !== null && row.limit > 0 && (
            <div className="h-1 mt-1 rounded bg-line overflow-hidden">
              <div
                className={`h-full ${barClass(row.used, row.limit)}`}
                style={{ width: `${Math.min(100, Math.round((row.used / row.limit) * 100))}%` }}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const field = "bg-bg border border-line rounded-lg px-3 py-2 text-sm outline-none focus:border-neon";

/**
 * Admin: per-workspace allowance overrides. A plan stays the standard package;
 * an override is the documented exception for one metric in one workspace, and
 * the same row the entitlement gate reads, so the screen cannot drift from what
 * is enforced.
 */
function OverridesPanel({
  workspaces,
  onChanged,
}: {
  workspaces: Workspace[];
  onChanged: () => void;
}) {
  const [orgId, setOrgId] = useState("");
  const [metric, setMetric] = useState("social.publishes");
  const [limit, setLimit] = useState("0");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Default to the first workspace, but never overwrite a choice already made.
  useEffect(() => {
    if (!orgId && workspaces[0]?.organisation) setOrgId(workspaces[0].organisation.id);
  }, [orgId, workspaces]);

  const rows = workspaces.flatMap((ws) =>
    ws.overrides.map((override) => ({ workspace: ws, override })),
  );
  const value = Number(limit);
  const valid = Boolean(orgId && metric.trim()) && Number.isInteger(value) && value >= 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.post("/billing/overrides", {
        orgId,
        metric: metric.trim(),
        limit: value,
        note: note.trim() || undefined,
      });
      setNotice(`${metric.trim()} is now capped at ${value} for this workspace.`);
      onChanged();
    } catch (err) {
      setError(errorMessage(err) ?? "Could not save the override.");
    } finally {
      setSaving(false);
    }
  };

  const clear = async (targetOrgId: string, targetMetric: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.del(
        `/billing/overrides/${encodeURIComponent(targetOrgId)}/${encodeURIComponent(targetMetric)}`,
      );
      setNotice(`${targetMetric} is back on the plan's limit.`);
      onChanged();
    } catch (err) {
      setError(errorMessage(err) ?? "Could not clear the override.");
    }
  };

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-black tracking-widest text-muted uppercase">Allowance overrides</h2>
      <p className="text-muted text-xs max-w-3xl">
        One metric with its own limit for one workspace. 0 blocks the feature; clearing the override
        restores the plan&apos;s limit. The entitlement gate reads this row, so a save takes effect on
        the next request.
      </p>

      {notice && <p className="text-neon text-sm">{notice}</p>}
      {error && (
        <p role="alert" className="text-alert text-sm">
          {error}
        </p>
      )}

      <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted">
          Workspace
          <select className={`${field} mt-1 block min-w-48`} value={orgId} onChange={(e) => setOrgId(e.target.value)}>
            {workspaces.map((ws) => (
              <option key={ws.organisation?.id} value={ws.organisation?.id}>
                {ws.organisation?.name ?? ws.organisation?.slug}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted">
          Metric
          <input
            className={`${field} mt-1 block w-52`}
            value={metric}
            onChange={(e) => setMetric(e.target.value)}
            placeholder="social.publishes"
            required
          />
        </label>
        <label className="text-xs text-muted">
          Limit
          <input
            type="number"
            min={0}
            step={1}
            required
            className={`${field} mt-1 block w-24`}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
        <label className="text-xs text-muted">
          Note
          <input
            className={`${field} mt-1 block w-56`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why this workspace differs"
          />
        </label>
        <button
          disabled={!valid || saving}
          className="bg-neon text-bg font-black rounded-lg px-4 py-2 text-xs tracking-widest disabled:opacity-40"
        >
          {saving ? "SAVING…" : "SET OVERRIDE"}
        </button>
      </form>

      <div className="border border-line rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface text-muted uppercase text-xs">
            <tr>
              <th className="text-left px-4 py-3">Workspace</th>
              <th className="text-left px-4 py-3">Metric</th>
              <th className="text-right px-4 py-3">Limit</th>
              <th className="text-left px-4 py-3">Note</th>
              <th className="text-right px-4 py-3">&nbsp;</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ workspace, override }) => (
              <tr key={`${workspace.organisation?.id}-${override.metric}`} className="border-t border-line">
                <td className="px-4 py-3">{workspace.organisation?.name ?? "—"}</td>
                <td className="px-4 py-3 font-mono text-xs">{override.metric}</td>
                <td className="px-4 py-3 text-right font-mono">{override.limit}</td>
                <td className="px-4 py-3 text-xs text-muted">{override.note ?? "—"}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => clear(workspace.organisation?.id ?? "", override.metric)}
                    className="text-alert text-xs underline"
                  >
                    CLEAR
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-muted text-xs">
                  Every workspace is on its plan&apos;s limits.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Admin: every workspace's plan, period and counters. Phase 1 has no checkout,
 * so the screen answers "what is this workspace on and what has it used", and
 * lets an administrator override one allowance without inventing a plan.
 */
export default function PlanAndUsage() {
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";
  const overview = useResource<Overview>(isAdmin ? "/billing/overview" : null);
  const plans = useResource<PlanRow[]>(isAdmin ? "/billing/plans" : null);

  const workspaces = overview.data?.workspaces ?? [];
  const planRows = plans.data ?? [];
  const comped = workspaces.filter((w) => w.subscription?.provider === "comp").length;
  const metered = workspaces.filter((w) => w.usage.length > 0).length;
  const error = overview.error ?? plans.error;
  const loading = overview.loading || plans.loading;

  return (
    <>
      <TopNav />
      <main className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        <div>
          <h1 className="text-2xl font-black tracking-wide">PLAN &amp; USAGE</h1>
          <p className="text-muted text-xs mt-1">
            Every workspace&apos;s plan, billing period and usage counters, plus any allowance
            overrides. Nothing is charged: no checkout and no payment provider are wired yet, and
            existing workspaces are comped for a year. Prices are the launch hypotheses from the
            vision document, not settled prices.
          </p>
        </div>

        {!isAdmin && me && <p className="text-muted text-sm">Admins only.</p>}
        {error && (
          <p role="alert" className="text-alert text-sm">
            {error}
          </p>
        )}
        {loading && <p className="text-muted text-xs">Loading plans and usage…</p>}

        {isAdmin && !loading && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="border border-line rounded-xl p-4">
                <div className="text-3xl font-black">{workspaces.length}</div>
                <div className="text-muted text-xs uppercase tracking-widest mt-1">Workspaces</div>
              </div>
              <div className="border border-line rounded-xl p-4">
                <div className="text-3xl font-black">{comped}</div>
                <div className="text-muted text-xs uppercase tracking-widest mt-1">Comped plans</div>
              </div>
              <div className="border border-line rounded-xl p-4">
                <div className="text-3xl font-black">{metered}</div>
                <div className="text-muted text-xs uppercase tracking-widest mt-1">
                  Workspaces with metered use
                </div>
              </div>
            </div>

            <div className="border border-line rounded-xl overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-muted uppercase text-xs">
                  <tr>
                    <th className="text-left px-4 py-3">Workspace</th>
                    <th className="text-left px-4 py-3">Type</th>
                    <th className="text-left px-4 py-3">Plan</th>
                    <th className="text-left px-4 py-3">Status</th>
                    <th className="text-left px-4 py-3">Period ends</th>
                    <th className="text-left px-4 py-3">Usage this period</th>
                    <th className="text-right px-4 py-3">Members</th>
                  </tr>
                </thead>
                <tbody>
                  {workspaces.map((ws) => (
                    <tr key={ws.organisation?.id ?? ws.organisation?.slug} className="border-t border-line align-top">
                      <td className="px-4 py-3">
                        <span className="font-bold">{ws.organisation?.name ?? "—"}</span>
                        <span className="block text-muted text-xs font-mono">
                          {ws.organisation?.slug}
                          {ws.organisation?.hub ? ` · ${ws.organisation.hub}` : ""}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {KIND_LABEL[ws.organisation?.kind ?? ""] ?? ws.organisation?.kind ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {ws.plan ? (
                          <>
                            <span className="text-muted">{ws.plan.name}</span>
                            <span className="block text-muted font-mono">{ws.plan.key}</span>
                          </>
                        ) : (
                          <span className="text-muted">No plan</span>
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 text-xs font-bold ${
                          STATUS_CLASS[ws.subscription?.status ?? ""] ?? "text-muted"
                        }`}
                      >
                        {ws.subscription?.status ?? "—"}
                        {ws.subscription?.provider && (
                          <span className="block text-muted font-normal">{ws.subscription.provider}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                        {day(ws.period.end)}
                        {ws.subscription?.cancelAtPeriodEnd && (
                          <span className="block text-warn">cancels</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <UsageCell rows={ws.usage} />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted">{ws.members}</td>
                    </tr>
                  ))}
                  {!workspaces.length && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-muted">
                        No workspaces yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <OverridesPanel workspaces={workspaces} onChanged={overview.reload} />

            <div className="space-y-3">
              <h2 className="text-sm font-black tracking-widest text-muted uppercase">Plans on the EDM hub</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {planRows.map((plan) => (
                  <div key={plan.id} className="border border-line rounded-xl p-4 space-y-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-bold">{plan.name}</span>
                      <span className="font-mono text-sm text-neon">{rand(plan.priceZar)}</span>
                    </div>
                    <div className="text-muted text-xs font-mono">{plan.key}</div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {Object.entries(plan.entitlements).map(([metric, limit]) => (
                        <span
                          key={metric}
                          className="text-[10px] uppercase tracking-wide border border-line rounded px-1.5 py-0.5 text-muted"
                        >
                          {metricLabel(metric)}: {limit}
                        </span>
                      ))}
                      {!Object.keys(plan.entitlements).length && (
                        <span className="text-muted text-xs">No metered allowances</span>
                      )}
                    </div>
                  </div>
                ))}
                {!planRows.length && !plans.loading && (
                  <p className="text-muted text-xs">No plans seeded on this hub.</p>
                )}
              </div>
            </div>
          </>
        )}
      </main>
    </>
  );
}
