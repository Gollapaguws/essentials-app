import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { prisma } from "@essentials/db";

export type Entitlements = Record<string, number>;

export interface UsageRow {
  metric: string;
  used: number;
  /** The limit in force: an override if there is one, otherwise the plan's. */
  limit: number | null;
  remaining: number | null;
  /** True when an administrator's override replaced the plan's limit. */
  overridden: boolean;
}

export interface QuotaOverrideView {
  metric: string;
  limit: number;
  note: string | null;
}

export interface BillingSummary {
  organisation: { id: string; name: string; slug: string; kind: string; hub: string | null } | null;
  subscription: {
    status: string;
    provider: string | null;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
  plan: { key: string; name: string; priceZar: number; entitlements: Entitlements } | null;
  period: { start: string; end: string };
  usage: UsageRow[];
  /** Administrator overrides for this workspace; empty when it is on the plan. */
  overrides: QuotaOverrideView[];
}

export interface PlanRow {
  id: string;
  key: string;
  name: string;
  priceZar: number;
  entitlements: Entitlements;
  hub: { slug: string; name: string };
}

export interface WorkspaceBilling extends BillingSummary {
  members: number;
}

/** First moment of the current month, UTC — the fallback period with no subscription. */
export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Exclusive end of that month. */
export function monthEnd(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export function asEntitlements(value: unknown): Entitlements {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Entitlements = {};
  for (const [metric, limit] of Object.entries(value as Record<string, unknown>)) {
    if (typeof limit === "number" && Number.isFinite(limit)) out[metric] = limit;
  }
  return out;
}

/**
 * Plans, subscriptions and usage counters — the commercial skeleton.
 *
 * Nothing here charges anyone: there is no checkout, no provider webhook and no
 * entitlement gate. The service answers "what is this workspace on, and what has
 * it used this period", which is what the admin screen and, later, the gates read.
 */
@Injectable()
export class BillingService {
  private readonly log = new Logger(BillingService.name);

  /** Active plans, cheapest first, with the hub they belong to. */
  async plans(): Promise<PlanRow[]> {
    const rows = await prisma.plan.findMany({
      where: { active: true },
      include: { hub: { select: { slug: true, name: true } } },
      orderBy: [{ hubId: "asc" }, { priceZar: "asc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      key: row.key,
      name: row.name,
      priceZar: row.priceZar,
      entitlements: asEntitlements(row.entitlements),
      hub: row.hub,
    }));
  }

  /**
   * One workspace's plan, period and counters.
   *
   * The period is the subscription's, not the calendar month: a plan can start
   * mid-month and the counters must roll with it. A workspace with no
   * subscription falls back to the calendar month and reports no plan rather than
   * inventing one.
   */
  async summaryFor(orgId: string): Promise<BillingSummary> {
    const [organisation, subscription, overrides] = await Promise.all([
      prisma.organisation.findUnique({
        where: { id: orgId },
        select: { id: true, name: true, slug: true, kind: true, hub: { select: { slug: true } } },
      }),
      prisma.subscription.findUnique({ where: { orgId }, include: { plan: true } }),
      prisma.quotaOverride.findMany({ where: { orgId }, orderBy: { metric: "asc" } }),
    ]);

    const start = subscription?.currentPeriodStart ?? monthStart();
    const end = subscription?.currentPeriodEnd ?? monthEnd();
    const counters = await prisma.usageCounter.findMany({
      where: { orgId, periodStart: start },
      orderBy: { metric: "asc" },
    });

    const entitlements = asEntitlements(subscription?.plan.entitlements);
    const overridden = new Map(overrides.map((row) => [row.metric, row]));
    const used = new Map(counters.map((row) => [row.metric, row.used]));
    // Only metrics that were actually counted, plus any an administrator has
    // overridden: an override on an unused metric is still a fact worth showing.
    const metrics = [...new Set([...used.keys(), ...overridden.keys()])].sort();

    return {
      organisation: organisation
        ? {
            id: organisation.id,
            name: organisation.name,
            slug: organisation.slug,
            kind: organisation.kind,
            hub: organisation.hub?.slug ?? null,
          }
        : null,
      subscription: subscription
        ? {
            status: subscription.status,
            provider: subscription.provider,
            currentPeriodStart: start.toISOString(),
            currentPeriodEnd: end.toISOString(),
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          }
        : null,
      plan: subscription?.plan
        ? {
            key: subscription.plan.key,
            name: subscription.plan.name,
            priceZar: subscription.plan.priceZar,
            entitlements,
          }
        : null,
      period: { start: start.toISOString(), end: end.toISOString() },
      usage: metrics.map((metric) => {
        const override = overridden.get(metric);
        const limit = override?.limit ?? entitlements[metric] ?? null;
        const count = used.get(metric) ?? 0;
        return {
          metric,
          used: count,
          limit,
          remaining: limit === null ? null : Math.max(0, limit - count),
          overridden: Boolean(override),
        };
      }),
      overrides: overrides.map(({ metric, limit, note }) => ({ metric, limit, note })),
    };
  }

  /**
   * Every workspace with its plan and usage — the admin "Plan & usage" screen.
   *
   * Counters are filtered in memory against each workspace's own period start,
   * because the period belongs to the subscription rather than to the month.
   */
  async overview(): Promise<{ workspaces: WorkspaceBilling[]; generatedAt: string }> {
    const organisations = await prisma.organisation.findMany({
      orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
      include: {
        hub: { select: { slug: true } },
        subscription: { include: { plan: true } },
        usageCounters: true,
        quotaOverrides: { orderBy: { metric: "asc" } },
        _count: { select: { members: true } },
      },
    });

    return {
      workspaces: organisations.map((org) => {
        const subscription = org.subscription;
        const start = subscription?.currentPeriodStart ?? monthStart();
        const end = subscription?.currentPeriodEnd ?? monthEnd();
        const entitlements = asEntitlements(subscription?.plan.entitlements);
        const overridden = new Map(org.quotaOverrides.map((row) => [row.metric, row]));
        const used = new Map(
          org.usageCounters
            .filter((row) => row.periodStart.getTime() === start.getTime())
            .map((row) => [row.metric, row.used]),
        );
        const metrics = [...new Set([...used.keys(), ...overridden.keys()])].sort();

        return {
          organisation: {
            id: org.id,
            name: org.name,
            slug: org.slug,
            kind: org.kind,
            hub: org.hub?.slug ?? null,
          },
          subscription: subscription
            ? {
                status: subscription.status,
                provider: subscription.provider,
                currentPeriodStart: start.toISOString(),
                currentPeriodEnd: end.toISOString(),
                cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
              }
            : null,
          plan: subscription?.plan
            ? {
                key: subscription.plan.key,
                name: subscription.plan.name,
                priceZar: subscription.plan.priceZar,
                entitlements,
              }
            : null,
          period: { start: start.toISOString(), end: end.toISOString() },
          usage: metrics.map((metric) => {
            const override = overridden.get(metric);
            const limit = override?.limit ?? entitlements[metric] ?? null;
            const count = used.get(metric) ?? 0;
            return {
              metric,
              used: count,
              limit,
              remaining: limit === null ? null : Math.max(0, limit - count),
              overridden: Boolean(override),
            };
          }),
          overrides: org.quotaOverrides.map(({ metric, limit, note }) => ({ metric, limit, note })),
          members: org._count.members,
        };
      }),
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Admin only: replace one workspace's limit for one metric. The plan is not
   * touched, so clearing the override restores exactly what it paid for.
   */
  async setQuotaOverride(
    orgId: string,
    metric: string,
    limit: number,
    note: string | null,
    createdBy: string,
  ): Promise<QuotaOverrideView> {
    const cleanMetric = metric.trim();
    // Metrics are namespaced ("social.publishes"). Refusing a typo here is the
    // difference between a limit and a silent no-op on a metric nobody reads.
    if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/.test(cleanMetric)) {
      throw new BadRequestException("A metric looks like \"social.publishes\".");
    }
    if (!Number.isInteger(limit) || limit < 0) {
      throw new BadRequestException("An override limit is a whole number of uses, 0 to block the feature.");
    }

    const organisation = await prisma.organisation.findUnique({ where: { id: orgId }, select: { id: true } });
    if (!organisation) throw new NotFoundException("Workspace not found");

    const row = await prisma.quotaOverride.upsert({
      where: { orgId_metric: { orgId, metric: cleanMetric } },
      create: { orgId, metric: cleanMetric, limit, note, createdBy },
      update: { limit, note, createdBy },
    });
    return { metric: row.metric, limit: row.limit, note: row.note };
  }

  /** Admin only: drop an override; the workspace goes back to its plan's limit. */
  async clearQuotaOverride(orgId: string, metric: string) {
    const { count } = await prisma.quotaOverride.deleteMany({ where: { orgId, metric } });
    return { removed: count };
  }

  /**
   * Count one use of a metered feature against the workspace's current period.
   *
   * Metering must never break the feature it is counting, so a failure is logged
   * and swallowed. The caller is a feature service on its success path; a missing
   * workspace is a programming error and is refused loudly instead.
   */
  async record(orgId: string | null | undefined, metric: string, amount = 1): Promise<void> {
    if (!orgId) return;
    if (!Number.isInteger(amount) || amount < 1) {
      throw new BadRequestException("A counter takes a positive whole number.");
    }
    try {
      const subscription = await prisma.subscription.findUnique({
        where: { orgId },
        select: { currentPeriodStart: true },
      });
      const periodStart = subscription?.currentPeriodStart ?? monthStart();
      await prisma.usageCounter.upsert({
        where: { orgId_metric_periodStart: { orgId, metric, periodStart } },
        update: { used: { increment: amount } },
        create: { orgId, metric, periodStart, used: amount },
      });
    } catch (err) {
      this.log.warn(`Could not record ${metric} for ${orgId}: ${(err as Error).message}`);
    }
  }
}
