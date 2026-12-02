import { ForbiddenException } from "@nestjs/common";
import { prisma, type Prisma, type Role } from "@essentials/db";
import type { JwtUser } from "./roles.guard";

/**
 * The one place workspace isolation is decided.
 *
 * Every customer-owned row must be read and written through these helpers. A
 * service that composes its own `OR: [{ orgId }, { promoterId }]` is the bug this
 * module exists to prevent: that union lets a person who belongs to two
 * companies see company A's rows while acting in company B.
 *
 * Rules:
 * - An admin is the only global reader. It is explicit (`isPlatformAdmin`), not
 *   implied by membership.
 * - Everyone else is confined to the active workspace. Rows that predate
 *   workspaces (`orgId = null`) stay reachable only by the person who created
 *   them — never by another member of a workspace, and never across workspaces.
 * - A row that *has* a workspace belongs to that workspace. Personal ownership
 *   of it grants nothing while acting elsewhere.
 */

/** Roles that cannot function without an active workspace. */
export const WORKSPACE_ROLES: ReadonlySet<Role> = new Set<Role>([
  "admin",
  "promoter",
  "venue_manager",
  "door",
]);

export function isPlatformAdmin(user: JwtUser): boolean {
  return user.role === "admin";
}

/**
 * The active workspace, or a refusal. Guest and artist accounts are deliberately
 * person-level and have no workspace; everything else must have one.
 */
export function requireWorkspace(user: JwtUser): string {
  if (!user.orgId) {
    throw new ForbiddenException({
      code: "WORKSPACE_REQUIRED",
      message: "No active workspace for this request.",
    });
  }
  return user.orgId;
}

/** Events the caller may read: the active workspace, plus their own legacy rows. */
export function eventScope(user: JwtUser): Prisma.EventWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.EventWhereInput = { orgId: null, promoterId: user.sub };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/** Venue rooms the caller may manage. */
export function venueScope(user: JwtUser): Prisma.VenueWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.VenueWhereInput = { orgId: null, managerId: user.sub };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/** DJ gigs the caller may read as the workspace that booked them. */
export function bookingScope(user: JwtUser): Prisma.ArtistBookingWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.ArtistBookingWhereInput = {
    orgId: null,
    event: { promoterId: user.sub },
  };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/** DJ invoices owed by the caller's workspace (with their own legacy rows). */
export function invoiceScope(user: JwtUser): Prisma.InvoiceWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.InvoiceWhereInput = {
    orgId: null,
    booking: { event: { promoterId: user.sub } },
  };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/** Door invoices owed by the caller's workspace (with their own legacy rows). */
export function doorInvoiceScope(user: JwtUser): Prisma.DoorInvoiceWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.DoorInvoiceWhereInput = {
    orgId: null,
    booking: { event: { promoterId: user.sub } },
  };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/**
 * Who may pay, print or email an invoice. A row that belongs to a workspace is
 * only manageable from inside that workspace; a legacy row keeps the promoter
 * who ran the night.
 */
export function canManageInvoice(
  user: JwtUser,
  invoice: {
    orgId: string | null;
    booking?: { event: { promoterId: string } } | null;
  },
): boolean {
  if (isPlatformAdmin(user)) return true;
  if (invoice.orgId) {
    return (
      invoice.orgId === user.orgId &&
      (user.role === "promoter" || user.role === "venue_manager")
    );
  }
  return invoice.booking?.event.promoterId === user.sub;
}

/** Social posts the caller may read. */
export function socialPostScope(user: JwtUser): Prisma.SocialPostWhereInput {
  if (isPlatformAdmin(user)) return {};
  const legacyOwned: Prisma.SocialPostWhereInput = { orgId: null, createdBy: user.sub };
  return user.orgId ? { OR: [{ orgId: user.orgId }, legacyOwned] } : legacyOwned;
}

/**
 * Door staff only see nights they are actually working. They are platform
 * members for authorisation, but that must never turn into a platform-wide list
 * of every promoter's guest list.
 */
export function doorEventScope(user: JwtUser): Prisma.EventWhereInput {
  return {
    doorBookings: {
      some: { status: { not: "cancelled" }, profile: { userId: user.sub } },
    },
  };
}

/** True when this door host holds a non-cancelled shift on the night. */
export async function isDoorStaffOnEvent(userId: string, eventId: string): Promise<boolean> {
  const booking = await prisma.doorBooking.findFirst({
    where: {
      eventId,
      status: { not: "cancelled" },
      profile: { userId },
    },
    select: { id: true },
  });
  return Boolean(booking);
}

/**
 * Managers of a night: its workspace's promoters, the venue manager who runs the
 * room, and admins. A person's historical ownership does not survive the row
 * being assigned to a workspace they are not acting in.
 */
export function canManageEvent(
  user: JwtUser,
  event: { promoterId: string; orgId: string | null; venue?: { managerId: string | null } | null },
): boolean {
  if (isPlatformAdmin(user)) return true;
  if (event.orgId) {
    if (event.orgId === user.orgId && user.role === "promoter") return true;
  } else if (event.promoterId === user.sub) {
    return true;
  }
  if (user.role === "venue_manager" && event.venue?.managerId === user.sub) return true;
  return false;
}

export function assertCanManageEvent(
  user: JwtUser,
  event: { promoterId: string; orgId: string | null; venue?: { managerId: string | null } | null },
): void {
  if (!canManageEvent(user, event)) {
    // 404-style refusal: do not confirm that another workspace's row exists.
    throw new ForbiddenException("Not your event");
  }
}

export function canManageVenue(
  user: JwtUser,
  venue: { managerId: string | null; orgId: string | null },
): boolean {
  if (isPlatformAdmin(user)) return true;
  if (venue.orgId) {
    if (venue.orgId === user.orgId) return true;
    // A venue manager runs the room, not a workspace; that person keeps their
    // access even when the room is billed to a customer workspace.
    return user.role === "venue_manager" && venue.managerId === user.sub;
  }
  return venue.managerId === user.sub;
}

export function assertCanManageVenue(
  user: JwtUser,
  venue: { managerId: string | null; orgId: string | null },
): void {
  if (!canManageVenue(user, venue)) throw new ForbiddenException("Not your venue");
}

export function canManageSocialPost(
  user: JwtUser,
  post: { createdBy: string; orgId: string | null },
): boolean {
  if (isPlatformAdmin(user)) return true;
  if (post.orgId) return post.orgId === user.orgId;
  return post.createdBy === user.sub;
}
