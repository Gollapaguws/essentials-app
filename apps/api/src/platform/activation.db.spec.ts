import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import type { NotificationsService } from "../notifications/notifications.service";
import type { LoyaltyService } from "../loyalty/loyalty.service";
import type { ArtistsService } from "../artists/artists.service";
import type { DoorGigsService } from "../door-gigs/door-gigs.service";
import { DjBookingService } from "../artists/dj-booking.service";
import { EventsService } from "../events/events.service";
import { PnlService } from "../events/pnl.service";
import { VenuesService } from "../venues/venues.service";
import { PlatformService } from "./platform.service";

/**
 * The Phase 3 exit path, end to end on a real Postgres.
 *
 * A brand-new workspace walks from an empty database to a recorded sale using
 * only the services the API calls: make a room, create a night, plan the slots,
 * take a DJ application and confirm it, then enter ticket takings. After each
 * step the checklist must tick exactly that step and nothing further, so
 * "the checklist ticks every step on the way" is proved rather than assumed.
 *
 * The last case runs the activation scorecard query from
 * `docs/runbooks/activation-scorecard.md`, narrowed to this one workspace, so the
 * metric and the product read the same column.
 *
 * Skipped unless TEST_DATABASE_URL names a `*_test` database.
 */
const testUrl = process.env.TEST_DATABASE_URL ?? "";
const databaseName = testUrl.split("?")[0].split("/").pop() ?? "";
const enabled = testUrl.length > 0 && databaseName.endsWith("_test");
const describeDb = enabled ? describe : describe.skip;

// Its own prefix: the other database specs clean up by prefix and may run beside
// this one.
const ORG = "act-org";
const PROMOTER = "act-promoter";
const DJ = "act-dj";
const PROFILE = "act-profile";

const config = { get: () => undefined } as unknown as ConfigService;
// Notifications are delivered elsewhere; this path only needs the calls to land.
const notifications = { deliver: async () => undefined } as unknown as NotificationsService;

const venues = new VenuesService(
  notifications,
  new DjBookingService(notifications, config),
  {} as ArtistsService,
  {} as DoorGigsService,
);
const djBooking = new DjBookingService(notifications, config);
// Creating a night in a room the promoter runs sends the DJ call; that is not
// part of the activation path, so the hook is a no-op here.
const events = new EventsService(
  config,
  {} as LoyaltyService,
  { announceApproval: () => undefined } as unknown as VenuesService,
  djBooking,
);
const pnl = new PnlService();
const platform = new PlatformService();

const promoter: JwtUser = {
  sub: PROMOTER,
  email: "promoter@activation.test",
  role: "promoter",
  orgId: ORG,
};
const dj: JwtUser = { sub: DJ, email: "dj@activation.test", role: "guest", orgId: "" };

async function cleanup() {
  const mine = { startsWith: "act-" };
  // Order matters: rows that point at the workspace go first.
  const orgEvents = await prisma.event.findMany({
    where: { OR: [{ orgId: ORG }, { id: mine }] },
    select: { id: true },
  });
  const eventIds = orgEvents.map((e) => e.id);
  await prisma.artistBooking.deleteMany({
    where: { OR: [{ orgId: ORG }, { id: mine }, { eventId: { in: eventIds } }] },
  });
  await prisma.eventSlot.deleteMany({ where: { eventId: { in: eventIds } } });
  await prisma.ticketTier.deleteMany({ where: { eventId: { in: eventIds } } });
  // Creating a night also opens its group chat, which points back at the night.
  await prisma.eventGroupChat.deleteMany({ where: { eventId: { in: eventIds } } });
  await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  await prisma.venue.deleteMany({ where: { OR: [{ orgId: ORG }, { id: mine }] } });
  await prisma.artistProfile.deleteMany({ where: { id: mine } });
  await prisma.membership.deleteMany({ where: { OR: [{ orgId: ORG }, { id: mine }] } });
  await prisma.user.deleteMany({ where: { OR: [{ id: mine }, { id: DJ }] } });
  await prisma.organisation.deleteMany({ where: { id: ORG } });
}

describeDb("A new workspace walking to its first sale (database)", () => {
  let venueId = "";
  let eventId = "";
  let slotId = "";
  let bookingId = "";
  let firstSaleAt: Date | null = null;

  beforeAll(async () => {
    await cleanup();
    await prisma.organisation.create({
      data: { id: ORG, name: "Activation Test", slug: "act-activation-test", kind: "promoter" },
    });
    await prisma.user.createMany({
      data: [
        { id: PROMOTER, email: promoter.email, name: "Promoter", role: "promoter" },
        { id: DJ, email: dj.email, name: "DJ", role: "guest" },
      ],
    });
    await prisma.membership.create({
      data: { id: "act-mem-promoter", orgId: ORG, userId: PROMOTER, role: "promoter" },
    });
    await prisma.artistProfile.create({
      data: { id: PROFILE, userId: DJ, stageName: "Activation DJ" },
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("starts with every step open", async () => {
    const state = await platform.onboarding(promoter);

    expect(state.organisation?.id).toBe(ORG);
    expect(state.steps).toEqual({
      venue: false,
      event: false,
      slots: false,
      lineup: false,
      published: false,
      sale: false,
    });
    expect(state.complete).toBe(false);
  });

  it("ticks the room when the promoter creates the venue", async () => {
    const venue = await venues.create(promoter, {
      name: `Activation Test Room ${Date.now()}`,
      address: "1 Test Street",
      capacity: 300,
    });
    venueId = venue.id;

    const state = await platform.onboarding(promoter);
    expect(state.steps.venue).toBe(true);
    expect(state.steps.event).toBe(false);
    expect(state.complete).toBe(false);
  });

  it("ticks the night and publish when it is created in a room the promoter runs", async () => {
    const event = await events.create(promoter, {
      venueId,
      title: "Activation Test Night",
      date: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      capacity: 200,
      djFeePerHour: 500,
    });
    eventId = event.id;

    // A promoter who manages the room is the venue: nobody is left to approve.
    expect(event.status).toBe("approved");

    const state = await platform.onboarding(promoter);
    expect(state.steps).toMatchObject({ venue: true, event: true, published: true, slots: false });
    expect(state.steps.lineup).toBe(false);
    expect(state.complete).toBe(false);
  });

  it("ticks the slots when the night gets a plan", async () => {
    const planned = await events.setSlots(promoter, eventId, {
      djFeePerHour: 500,
      budget: 4000,
      slotCount: 3,
      slotMinutes: 60,
      slotStart: "20:00",
    });
    expect(planned?.slots.length).toBeGreaterThan(0);
    slotId = planned!.slots[0].id;

    const state = await platform.onboarding(promoter);
    expect(state.steps.slots).toBe(true);
    expect(state.steps.lineup).toBe(false);
    expect(state.complete).toBe(false);
  });

  it("ticks the lineup when a DJ applies and the promoter confirms the set", async () => {
    const application = await djBooking.apply(dj, { eventId });
    bookingId = application.id;
    expect(application.status).toBe("pending");

    const confirmed = await djBooking.decide(promoter, bookingId, { confirm: true, slotId });
    expect(confirmed?.status).toBe("confirmed");
    expect(confirmed?.slotId).toBe(slotId);

    const state = await platform.onboarding(promoter);
    expect(state.steps.lineup).toBe(true);
    expect(state.steps.sale).toBe(false);
    expect(state.complete).toBe(false);
  });

  it("ticks the sale and closes the checklist on the first recorded takings", async () => {
    await pnl.addTier(promoter, eventId, { name: "Early", price: 100, allocatedQty: 50, soldQty: 1 });

    const state = await platform.onboarding(promoter);
    expect(state.steps.sale).toBe(true);
    expect(state.complete).toBe(true);

    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    firstSaleAt = event.firstSaleAt;
    expect(firstSaleAt).toBeInstanceOf(Date);
  });

  it("never moves the first-sale stamp when the numbers are edited later", async () => {
    const tiers = await prisma.ticketTier.findMany({ where: { eventId } });
    await pnl.updateTier(promoter, eventId, tiers[0].id, { soldQty: 30 });
    // A second, already-sold tier is the door takings entered after the night.
    await pnl.addTier(promoter, eventId, { name: "Door", price: 150, allocatedQty: 20, soldQty: 4 });

    const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
    expect(event.firstSaleAt?.getTime()).toBe(firstSaleAt?.getTime());
  });

  it("counts the workspace in the activation scorecard", async () => {
    // The runbook query, narrowed to this workspace so the number is readable.
    const [row] = await prisma.$queryRaw<
      { workspaces: number; with_first_sale: number; activation_pct: number; median_days_to_sale: number }[]
    >`
      WITH workspace AS (
        SELECT o.id, o."createdAt", MIN(e."firstSaleAt") AS "firstSaleAt"
        FROM "Organisation" o
        LEFT JOIN "Event" e ON e."orgId" = o.id
        WHERE o.kind <> 'platform' AND o.id = ${ORG}
        GROUP BY o.id, o."createdAt"
      )
      SELECT
        COUNT(*)::int AS workspaces,
        COUNT("firstSaleAt")::int AS with_first_sale,
        ROUND(100.0 * COUNT("firstSaleAt") / COUNT(*), 1)::float8 AS activation_pct,
        ROUND(
          PERCENTILE_CONT(0.5) WITHIN GROUP (
            ORDER BY EXTRACT(EPOCH FROM ("firstSaleAt" - "createdAt")) / 86400
          )::numeric,
          1
        )::float8 AS median_days_to_sale
      FROM workspace
    `;

    expect(row.workspaces).toBe(1);
    expect(row.with_first_sale).toBe(1);
    expect(row.activation_pct).toBe(100);
    expect(row.median_days_to_sale).toBeGreaterThanOrEqual(0);
    expect(row.median_days_to_sale).toBeLessThan(1);
  });
});
