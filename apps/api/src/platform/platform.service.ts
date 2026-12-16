import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ArtistBookingStatus, EventStatus, prisma, type Role } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { deleteEventCascade } from "../events/event-cascade";
import { eventScope, venueScope } from "../common/org-scope";

export interface OrganisationSummary {
  id: string;
  name: string;
  slug: string;
  kind: string;
}

export interface MemberOrganisation extends OrganisationSummary {
  role: Role;
}

/** One person in a workspace, with the role that applies there and their account role. */
export interface OrganisationMember {
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  platformRole: Role;
  joinedAt: Date;
}

/** First-run checklist for a new customer workspace. */
export interface PromoterOnboarding {
  organisation: Pick<OrganisationSummary, "id" | "name" | "slug"> | null;
  steps: {
    venue: boolean;
    event: boolean;
    slots: boolean;
    lineup: boolean;
    published: boolean;
    sale: boolean;
  };
  complete: boolean;
}

interface CacheEntry {
  organisations: MemberOrganisation[];
  expires: number;
}

/** A platform-wide workspace for administrators and rows with no customer owner. */
const PLATFORM_ORG_SLUG = "sonus";
const CACHE_TTL_MS = 60_000;

/**
 * Tenancy for promoters using the platform as a service.
 *
 * A membership is the source of truth for which workspace a signed-in person may
 * act in. The guard asks this service once per request (memoised per process for
 * a minute) and puts `orgId` on the request; feature services scope their writes
 * and reads to it. Administrators fall back to the platform workspace, so the
 * existing single-operator console keeps working.
 */
@Injectable()
export class PlatformService {
  private readonly cache = new Map<string, CacheEntry>();

  /** Workspaces this account belongs to. Cached briefly because every request asks. */
  async organisationsFor(userId: string): Promise<MemberOrganisation[]> {
    const hit = this.cache.get(userId);
    if (hit && hit.expires > Date.now()) return hit.organisations;

    const rows = await prisma.membership.findMany({
      where: { userId },
      include: { organisation: true },
      orderBy: { createdAt: "asc" },
    });
    const organisations = rows.map((row) => ({
      id: row.organisation.id,
      name: row.organisation.name,
      slug: row.organisation.slug,
      kind: row.organisation.kind,
      role: row.role,
    }));
    this.cache.set(userId, { organisations, expires: Date.now() + CACHE_TTL_MS });
    return organisations;
  }

  /**
   * The workspace this request acts in. A client may pick one with `x-org-id`;
   * an id the person is not a member of is ignored rather than trusted.
   */
  async activeOrgId(
    userId: string,
    role: Role,
    email: string,
    requested?: string,
  ): Promise<string | null> {
    const organisations = await this.organisationsFor(userId);
    if (requested) {
      if (organisations.some((org) => org.id === requested)) return requested;
      // Admins administer every workspace, so they may inspect one they are not
      // a member of. A bogus id simply scopes reads to nothing.
      if (role === "admin") return requested;
    }

    // A promoter may also hold staff access to the platform workspace. Their
    // customer workspace is the meaningful default, not whichever membership
    // happened to be created first.
    if (role === "promoter") {
      const customer = organisations.find((org) => org.kind === "promoter");
      if (customer) return customer.id;
      return (await this.personalOrganisation(userId, email)).id;
    }

    if (role === "admin") {
      const platform = organisations.find((org) => org.kind === "platform");
      return platform?.id ?? (await this.platformOrganisation()).id;
    }

    return organisations[0]?.id ?? null;
  }

  /**
   * The workspace this request acts in and the caller's role inside it.
   *
   * `role` is null when the account is not a member — which only an admin
   * inspecting another workspace can be — or when no workspace resolved. The
   * caller keeps their platform role in that case.
   */
  async activeOrg(
    userId: string,
    role: Role,
    email: string,
    requested?: string,
  ): Promise<{ orgId: string | null; role: Role | null }> {
    const orgId = await this.activeOrgId(userId, role, email, requested);
    const organisations = await this.organisationsFor(userId);
    return { orgId, role: organisations.find((org) => org.id === orgId)?.role ?? null };
  }

  /** What the console needs to render a workspace switcher, if it ever has one. */
  async context(userId: string, role: Role, email: string, requested?: string) {
    const memberships = await this.organisationsFor(userId);
    const activeId = await this.activeOrgId(userId, role, email, requested);
    const organisations: MemberOrganisation[] =
      role === "admin"
        ? (await this.listAll()).map((org) => ({
            id: org.id,
            name: org.name,
            slug: org.slug,
            kind: org.kind,
            role: "admin" as Role,
          }))
        : memberships;
    const active =
      organisations.find((org) => org.id === activeId) ??
      memberships.find((org) => org.id === activeId) ??
      null;
    return { active, organisations };
  }

  /**
   * What a new promoter has set up so far. Counts use the same workspace-or-owner
   * union as the feature services, so legacy rows count for their creator and a
   * checklist tick can never disagree with the page it links to.
   */
  async onboarding(user: JwtUser): Promise<PromoterOnboarding> {
    if (user.role !== "promoter") {
      throw new ForbiddenException("Onboarding is for promoter workspaces.");
    }

    const orgId = user.orgId ?? null;
    const eventsWhere = eventScope(user);
    const venuesWhere = venueScope(user);

    const [
      organisation,
      venues,
      events,
      eventsWithSlots,
      confirmedBookings,
      publishedEvents,
      recordedSales,
    ] = await Promise.all([
      orgId
        ? prisma.organisation.findUnique({
            where: { id: orgId },
            select: { id: true, name: true, slug: true },
          })
        : null,
      prisma.venue.count({ where: venuesWhere }),
      prisma.event.count({ where: eventsWhere }),
      prisma.event.count({
        where: {
          AND: [
            eventsWhere,
            { slots: { some: {} }, status: { not: EventStatus.cancelled } },
          ],
        },
      }),
      prisma.artistBooking.count({
        where: {
          status: { in: [ArtistBookingStatus.confirmed, ArtistBookingStatus.completed] },
          event: eventsWhere,
        },
      }),
      // Publishing is the state the public site actually reads, so the checklist
      // uses the same test the site does rather than a flag of its own.
      prisma.event.count({
        where: {
          AND: [eventsWhere, { status: { in: [EventStatus.approved, EventStatus.live] } }],
        },
      }),
      // A sale is a night carrying the first-sale stamp the P&L sets. Reading the
      // stamp, not `soldQty`, keeps the checklist and the activation scorecard on
      // the same number.
      prisma.event.count({
        where: { AND: [eventsWhere, { firstSaleAt: { not: null } }] },
      }),
    ]);

    const steps = {
      // Creating a night also counts: the event form picks an existing room when
      // the promoter does not run their own.
      venue: venues > 0 || events > 0,
      event: events > 0,
      slots: eventsWithSlots > 0,
      lineup: confirmedBookings > 0,
      published: publishedEvents > 0,
      sale: recordedSales > 0,
    };

    return {
      organisation,
      steps,
      complete: Object.values(steps).every(Boolean),
    };
  }

  /** Admin: every customer workspace, with enough detail to see who is on it. */
  async listAll() {
    // SONUS is the platform these workspaces run on, not a workspace itself:
    // it appears only as the admin's home context, never in this list.
    return prisma.organisation.findMany({
      where: { kind: { not: "platform" } },
      orderBy: [{ kind: "asc" }, { createdAt: "asc" }],
      include: { _count: { select: { members: true, events: true, venues: true } } },
    });
  }

  /** Admin: create a workspace before (or after) its promoter account exists. */
  async createOrganisation(name: string): Promise<OrganisationSummary> {
    const clean = name.trim();
    if (!clean) throw new BadRequestException("An organisation needs a name.");

    const base =
      clean
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 50) || "org";

    for (let attempt = 1; attempt <= 50; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${attempt}`;
      try {
        return await prisma.organisation.create({
          data: { name: clean, slug, kind: "promoter" },
        });
      } catch (err) {
        if (isUniqueViolation(err)) continue;
        throw err;
      }
    }
    throw new BadRequestException("Could not allocate a unique organisation slug.");
  }

  /**
   * Put an existing account into a workspace with the role it will act with
   * there. The membership role may differ from the account's platform role:
   * that is how one person is a promoter in their own workspace and a venue
   * manager in somebody else's. The guard reads the membership for the active
   * workspace, so this is the role that applies — and it can never be `admin`,
   * which stays platform-wide.
   */
  async addMember(orgId: string, email: string, role: Role) {
    const [org, user] = await Promise.all([
      prisma.organisation.findUnique({ where: { id: orgId } }),
      prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } }),
    ]);
    if (!org) throw new NotFoundException("Organisation not found");
    if (!user) throw new NotFoundException("Account not found");
    if (role === "admin") {
      throw new BadRequestException("Admin is a platform role; a workspace membership cannot grant it.");
    }

    const membership = await prisma.membership.upsert({
      where: { orgId_userId: { orgId, userId: user.id } },
      update: { role },
      create: { orgId, userId: user.id, role },
    });
    this.invalidate(user.id);
    return { membership, organisation: org, user: { id: user.id, email: user.email } };
  }

  /**
   * Change the role a person holds in one workspace. Their account role and
   * every other membership are untouched, which is the point of per-workspace
   * roles; `admin` remains platform-wide and cannot be granted here.
   */
  async setMemberRole(orgId: string, userId: string, role: Role): Promise<OrganisationMember> {
    if (role === "admin") {
      throw new BadRequestException("Admin is a platform role; a workspace membership cannot grant it.");
    }

    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");

    const existing = await prisma.membership.findUnique({
      where: { orgId_userId: { orgId, userId } },
    });
    if (!existing) throw new NotFoundException("Membership not found");

    const updated = await prisma.membership.update({
      where: { orgId_userId: { orgId, userId } },
      data: { role },
      include: { user: { select: { id: true, email: true, name: true, role: true } } },
    });
    // The guard caches a person's memberships for a minute; a role change must
    // apply on their next request, not after the cache expires.
    this.invalidate(userId);
    return memberView(updated);
  }

  async removeMember(orgId: string, userId: string) {
    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");
    const { count } = await prisma.membership.deleteMany({ where: { orgId, userId } });
    this.invalidate(userId);
    return { ok: true, removed: count };
  }

  /**
   * Admin: what deleting a workspace would destroy, shown before the confirm.
   * Every one of these belongs to the workspace — its own nights, rooms, and the
   * bookings, invoices and posts that hang off them — so the number is the whole
   * blast radius, not just the event count.
   */
  async workspaceContents(orgId: string) {
    const org = await prisma.organisation.findUnique({
      where: { id: orgId },
      include: { _count: { select: { members: true, events: true, venues: true } } },
    });
    if (!org) throw new NotFoundException("Organisation not found");

    const [bookings, invoices, doorInvoices, promotions, socialPosts] = await Promise.all([
      prisma.artistBooking.count({ where: { orgId } }),
      prisma.invoice.count({ where: { orgId } }),
      prisma.doorInvoice.count({ where: { orgId } }),
      prisma.promotion.count({ where: { orgId } }),
      prisma.socialPost.count({ where: { orgId } }),
    ]);

    return {
      organisation: { id: org.id, name: org.name, slug: org.slug, kind: org.kind },
      counts: {
        members: org._count.members,
        events: org._count.events,
        venues: org._count.venues,
        bookings,
        invoices: invoices + doorInvoices,
        promotions,
        socialPosts,
      },
    };
  }

  /**
   * Admin: everything one workspace holds, in a shape the detail screen can
   * render without one request per card. Artists and door staff come from
   * memberships; venues, events and invoices are owned by the workspace.
   */
  async workspaceDetail(orgId: string) {
    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");

    const [venues, events, invoices, members, managerMembers, admins] = await Promise.all([
      prisma.venue.findMany({
        where: { orgId },
        select: {
          id: true,
          name: true,
          address: true,
          capacity: true,
          manager: { select: { id: true, name: true, email: true } },
        },
        orderBy: { name: "asc" },
      }),
      prisma.event.findMany({
        where: { orgId },
        select: {
          id: true,
          title: true,
          date: true,
          status: true,
          venue: { select: { name: true } },
          _count: { select: { artistBookings: true, guestLists: true } },
        },
        orderBy: { date: "desc" },
      }),
      prisma.invoice.findMany({
        where: { orgId },
        select: {
          id: true,
          number: true,
          status: true,
          total: true,
          venue: { select: { name: true } },
          artist: { select: { stageName: true } },
        },
        orderBy: { number: "desc" },
      }),
      prisma.membership.findMany({
        where: { orgId, role: { in: ["artist", "door"] } },
        select: {
          role: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              artistProfile: { select: { stageName: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.membership.findMany({
        where: { orgId, role: { in: ["promoter", "venue_manager"] } },
        select: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.user.findMany({
        where: { role: "admin" },
        select: { id: true, name: true, email: true },
        orderBy: { email: "asc" },
      }),
    ]);

    const people = members.map((row) => ({
      id: row.user.id,
      name: row.user.artistProfile?.stageName ?? row.user.name,
      email: row.user.email,
      role: row.role,
      joinedAt: row.createdAt,
    }));

    // Who can be handed a room: the workspace's promoters and venue managers,
    // plus platform admins (the venue may be run from the platform workspace).
    const managers = new Map<string, { id: string; name: string | null; email: string }>();
    for (const row of managerMembers) managers.set(row.user.id, row.user);
    for (const admin of admins) managers.set(admin.id, admin);

    return {
      organisation: { id: org.id, name: org.name, slug: org.slug, kind: org.kind },
      artists: people.filter((row) => row.role === "artist"),
      doorStaff: people.filter((row) => row.role === "door"),
      managers: [...managers.values()],
      venues,
      events,
      invoices,
    };
  }

  /**
   * Admin: hand one venue to an account. The venue has to belong to the
   * workspace in the path, and the manager has to work there (or be a platform
   * admin), so a picker cannot attach a room to an unrelated account.
   */
  async setVenueManager(orgId: string, venueId: string, managerId?: string | null) {
    const venue = await prisma.venue.findFirst({ where: { id: venueId, orgId } });
    if (!venue) throw new NotFoundException("Venue not found in this workspace");

    if (managerId) {
      const user = await prisma.user.findUnique({
        where: { id: managerId },
        select: {
          id: true,
          role: true,
          memberships: { where: { orgId }, select: { role: true } },
        },
      });
      if (!user) throw new NotFoundException("Account not found");
      if (user.role !== "admin" && user.memberships.length === 0) {
        throw new BadRequestException("The venue manager must belong to this workspace.");
      }
    }

    return prisma.venue.update({
      where: { id: venueId },
      data: { managerId: managerId || null },
      select: { id: true, name: true, manager: { select: { id: true, name: true, email: true } } },
    });
  }

  /**
   * Admin: delete a workspace and everything it owns.
   *
   * The caller has to echo the workspace name, because this cannot be undone and
   * the name is the only thing that proves they picked the workspace they meant.
   * Data goes in FK order: each night via the shared event cascade, then the
   * bookings and invoices that outlive their night, then the rooms themselves.
   * A room still hosting another workspace's night stops the delete rather than
   * quietly detaching that night from its venue.
   */
  async removeOrganisation(orgId: string, confirm?: string, actor?: JwtUser) {
    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");

    // SONUS is where unowned data and admin memberships live; deleting it would
    // break the platform rather than remove a customer.
    if (org.kind === "platform" || org.slug === PLATFORM_ORG_SLUG) {
      throw new BadRequestException("The platform workspace cannot be deleted.");
    }
    if (confirm?.trim() !== org.name) {
      throw new BadRequestException(
        `Type the workspace name exactly (“${org.name}”) to confirm deleting it.`,
      );
    }

    const eventIds = (
      await prisma.event.findMany({ where: { orgId }, select: { id: true } })
    ).map((row) => row.id);
    const venues = await prisma.venue.findMany({ where: { orgId }, select: { id: true } });
    const venueIds = venues.map((row) => row.id);

    const counts = {
      events: eventIds.length,
      venues: venueIds.length,
      bookings: await prisma.artistBooking.count({ where: { orgId } }),
      invoices: await prisma.invoice.count({ where: { orgId } }),
      doorInvoices: await prisma.doorInvoice.count({ where: { orgId } }),
      promotions: await prisma.promotion.count({ where: { orgId } }),
      socialPosts: await prisma.socialPost.count({ where: { orgId } }),
      streamTargets: await prisma.streamTarget.count({ where: { orgId } }),
      members: await prisma.membership.count({ where: { orgId } }),
    };

    await prisma.$transaction(async (tx) => {
      for (const eventId of eventIds) await deleteEventCascade(tx, eventId);

      // Bookings and invoices can survive their night (or predate workspaces).
      const bookings = await tx.artistBooking.findMany({
        where: { orgId },
        select: { id: true },
      });
      const bookingIds = bookings.map((row) => row.id);
      await tx.bookingRouteLeg.deleteMany({ where: { bookingId: { in: bookingIds } } });

      // An invoice may predate workspaces (orgId null) but still bill a gig here,
      // and it blocks deleting that booking. Take it by either edge.
      const invoices = await tx.invoice.findMany({
        where: { OR: [{ orgId }, { bookingId: { in: bookingIds } }] },
        select: { id: true },
      });
      const invoiceIds = invoices.map((row) => row.id);
      await tx.invoiceItem.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await tx.payment.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await tx.invoice.deleteMany({ where: { id: { in: invoiceIds } } });

      const doorInvoices = await tx.doorInvoice.findMany({
        where: { orgId },
        select: { id: true },
      });
      await tx.doorInvoiceItem.deleteMany({
        where: { invoiceId: { in: doorInvoices.map((row) => row.id) } },
      });
      await tx.doorInvoice.deleteMany({ where: { orgId } });

      await tx.artistBooking.deleteMany({ where: { orgId } });
      await tx.promotion.deleteMany({ where: { orgId } });
      await tx.socialPost.deleteMany({ where: { orgId } });
      await tx.streamTarget.deleteMany({ where: { orgId } });

      if (venueIds.length > 0) {
        // A venue is shared by the nights that use it; deleting one that still
        // hosts another workspace's night would orphan that night's address.
        const stillBooked = await tx.event.count({
          where: { venueId: { in: venueIds } },
        });
        if (stillBooked > 0) {
          throw new BadRequestException(
            `${stillBooked} event${stillBooked === 1 ? "" : "s"} outside this workspace still use its venue. Move or delete ${stillBooked === 1 ? "it" : "them"} first.`,
          );
        }
        await tx.doorLog.deleteMany({ where: { venueId: { in: venueIds } } });
        await tx.venue.deleteMany({ where: { id: { in: venueIds } } });
      }

      // Memberships, subscription counters and overrides cascade with the row.
      await tx.organisation.delete({ where: { id: orgId } });
    });

    // The guard caches memberships per person; this workspace no longer exists.
    this.invalidate();

    await prisma.authEvent
      .create({
        data: {
          // A workspace is not an account, so the trail lives in meta only.
          kind: "workspace_deleted",
          meta: {
            organisationId: org.id,
            name: org.name,
            slug: org.slug,
            ...counts,
            actor: actor?.email ?? "unknown admin",
            actorId: actor?.sub ?? null,
          },
        },
      })
      .catch(() => undefined);

    return { ok: true as const, id: org.id, name: org.name, deleted: counts };
  }

  async members(orgId: string) {
    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");
    const rows = await prisma.membership.findMany({
      where: { orgId },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { id: true, email: true, name: true, role: true } } },
    });
    return {
      organisation: org,
      members: rows.map(memberView),
    };
  }

  /**
   * Keep memberships aligned with the account's platform role after a role
   * change. A membership may hold a different role deliberately, but an
   * explicit platform-wide change is a decision to realign every workspace it
   * belongs to; per-workspace variation is then set again with `addMember`.
   *
   * Memberships are updated, never deleted: a promoter demoted to guest and then
   * promoted back has to land in the workspace they already built rather than a
   * fresh empty one, or their events would be orphaned.
   */
  async syncRole(userId: string, email: string, role: Role, organisationName?: string): Promise<void> {
    await prisma.membership.updateMany({ where: { userId }, data: { role } });
    this.invalidate(userId);

    // A workspace role also needs a workspace to act in; attachNewUser is a
    // no-op when the account already has the right one.
    if (role === "promoter" || role === "admin" || role === "venue_manager" || role === "door") {
      await this.attachNewUser(userId, email, role, organisationName);
    }
  }

  /**
   * Called when an admin provisions an account. An organisation is optional for
   * a promoter (one is made from their email); admins and staff join the SONUS
   * workspace. Guests and DJs need no workspace of their own.
   */
  async attachNewUser(
    userId: string,
    email: string,
    role: Role,
    organisationName?: string,
  ): Promise<OrganisationSummary | null> {
    const existing = await this.organisationsFor(userId);

    // Re-running provisioning must not make a second customer workspace. A
    // person promoted from staff may already have the platform workspace, which
    // does not count as their promoter workspace.
    if (role === "promoter") {
      const current = existing.find((org) => org.kind === "promoter");
      if (current) return current;

      const name =
        organisationName?.trim() ||
        `${email.split("@")[0]?.replace(/[._-]+/g, " ") || "Promoter"} Presents`;
      const org = await this.createOrganisation(name);
      await this.addMembership(org.id, userId, role);
      return org;
    }

    if (role === "admin" || role === "venue_manager" || role === "door") {
      const org = await this.platformOrganisation();
      await this.addMembership(org.id, userId, role);
      return org;
    }

    return null;
  }

  /** Drop the cached membership list after a change, in this process. */
  invalidate(userId?: string): void {
    if (userId) this.cache.delete(userId);
    else this.cache.clear();
  }

  private async addMembership(orgId: string, userId: string, role: Role) {
    await prisma.membership.upsert({
      where: { orgId_userId: { orgId, userId } },
      update: { role },
      create: { orgId, userId, role },
    });
    this.invalidate(userId);
  }

  /** A promoter's own workspace, created on first authenticated request if needed. */
  private async personalOrganisation(userId: string, email: string) {
    const slug = `promoter-${userId}`;
    const existing = await prisma.organisation.findUnique({ where: { slug } });
    if (existing) {
      await this.addMembership(existing.id, userId, "promoter");
      return existing;
    }

    const localpart = email.split("@")[0]?.replace(/[._-]+/g, " ") || "Promoter";
    try {
      const created = await prisma.organisation.create({
        data: { name: `${localpart} Presents`, slug, kind: "promoter" },
      });
      await this.addMembership(created.id, userId, "promoter");
      return created;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const raced = await prisma.organisation.findUnique({ where: { slug } });
      if (!raced) throw err;
      await this.addMembership(raced.id, userId, "promoter");
      return raced;
    }
  }

  /** The platform's own workspace, used by admins and unowned rows. */
  async platformOrganisation(): Promise<OrganisationSummary> {
    const existing = await prisma.organisation.findUnique({ where: { slug: PLATFORM_ORG_SLUG } });
    if (existing) return existing;

    try {
      return await prisma.organisation.create({
        data: { id: "org-sonus", name: "SONUS", slug: PLATFORM_ORG_SLUG, kind: "platform" },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const raced = await prisma.organisation.findUnique({ where: { slug: PLATFORM_ORG_SLUG } });
      if (!raced) throw err;
      return raced;
    }
  }
}

function memberView(row: {
  role: Role;
  createdAt: Date;
  user: { id: string; email: string; name: string | null; role: Role };
}): OrganisationMember {
  return {
    userId: row.user.id,
    email: row.user.email,
    name: row.user.name,
    role: row.role,
    platformRole: row.user.role,
    joinedAt: row.createdAt,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "P2002");
}
