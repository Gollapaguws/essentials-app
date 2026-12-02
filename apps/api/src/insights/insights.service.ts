import { Injectable, ForbiddenException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { eventScope } from "../common/org-scope";

/**
 * Phase 4 advanced analytics (excludes multi-promoter onboarding & white-label).
 * - LTV: per-guest lifetime value = estimated door spend (door cover estimate
 *   configurable) + loyalty free-entry cost offset.
 * - Cohorts: guests bucketed by first check-in month, retention = share of the
 *   cohort that checked in during each subsequent month.
 */
@Injectable()
export class InsightsService {
  async ltv(user: JwtUser) {
    if (user.role !== "promoter" && user.role !== "admin") throw new ForbiddenException();
    // Start from the workspace's own check-ins. Querying every guest account and
    // filtering the relation instead leaked the names and emails of guests who
    // never visited this workspace (their `visits` was simply zero).
    const checkins = await prisma.guestList.findMany({
      where: { event: eventScope(user), status: "checked_in" },
      select: {
        user: { select: { id: true, name: true, email: true } },
        event: { select: { date: true } },
      },
    });

    const doorCoverEstimate = 150; // estimated avg cover spend per attended night
    const byGuest = new Map<
      string,
      { userId: string; name: string | null; email: string; visits: number; firstVisit: Date }
    >();
    for (const checkin of checkins) {
      const row = byGuest.get(checkin.user.id) ?? {
        userId: checkin.user.id,
        name: checkin.user.name,
        email: checkin.user.email,
        visits: 0,
        firstVisit: checkin.event.date,
      };
      row.visits += 1;
      if (checkin.event.date < row.firstVisit) row.firstVisit = checkin.event.date;
      byGuest.set(checkin.user.id, row);
    }

    const rows = [...byGuest.values()]
      .map((guest) => {
        const doorSpend = guest.visits * doorCoverEstimate;
        return { ...guest, doorSpend, ltv: doorSpend };
      })
      .sort((a, b) => b.ltv - a.ltv);

    return {
      averageLtv: rows.length ? Math.round(rows.reduce((s, r) => s + r.ltv, 0) / rows.length) : 0,
      topGuests: rows.slice(0, 10),
    };
  }

  /** Monthly cohorts with 6-month retention curve. */
  async cohorts(user: JwtUser) {
    if (user.role !== "promoter" && user.role !== "admin") throw new ForbiddenException();
    const promoterFilter = { event: eventScope(user) };

    const checkins = await prisma.guestList.findMany({
      where: { ...promoterFilter, status: "checked_in" },
      select: { userId: true, event: { select: { date: true } } },
    });

    const firstVisitByUser = new Map<string, Date>();
    for (const c of checkins) {
      const prev = firstVisitByUser.get(c.userId);
      if (!prev || c.event.date < prev) firstVisitByUser.set(c.userId, c.event.date);
    }
    const monthKey = (d: Date) => d.toISOString().slice(0, 7);

    const cohortMembers = new Map<string, Set<string>>();
    for (const [userId, date] of firstVisitByUser) {
      const k = monthKey(date);
      if (!cohortMembers.has(k)) cohortMembers.set(k, new Set());
      cohortMembers.get(k)!.add(userId);
    }

    // activity per user-month
    const activeMonths = new Map<string, Set<string>>();
    for (const c of checkins) {
      const k = `${monthKey(c.event.date)}`;
      if (!activeMonths.has(k)) activeMonths.set(k, new Set());
      activeMonths.get(k)!.add(c.userId);
    }

    const nowMonth = new Date().toISOString().slice(0, 7);
    const cohorts = [...cohortMembers.keys()].sort().map((cohort) => {
      const members = cohortMembers.get(cohort)!;
      const size = members.size;
      const retention: { month: number; pct: number }[] = [];
      for (let m = 0; m <= 6; m++) {
        const [y, mo] = cohort.split("-").map(Number);
        const target = monthKey(new Date(Date.UTC(y, mo - 1 + m, 1)));
        if (target > nowMonth) break;
        const active = [...members].filter((u) => activeMonths.get(target)?.has(u)).length;
        retention.push({ month: m, pct: size ? Math.round((active / size) * 100) : 0 });
      }
      return { cohort, size, retention };
    });

    return cohorts;
  }
}
