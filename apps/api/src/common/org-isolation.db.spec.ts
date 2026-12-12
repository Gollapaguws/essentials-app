import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import type { JwtUser } from "./roles.guard";
import { EventsService } from "../events/events.service";
import { InvoicesService } from "../artists/invoices.service";
import { DoorGigsService } from "../door-gigs/door-gigs.service";
import { PromotionsService } from "../promotions/promotions.service";
import { ArtistsService } from "../artists/artists.service";
import { DjBookingService } from "../artists/dj-booking.service";
import { GroupChatService } from "../events/group-chat.service";
import { InsightsService } from "../insights/insights.service";

/**
 * Two real workspaces in Postgres, driven through the services a customer
 * actually calls. A mocked Prisma client can only assert the query we wrote; it
 * cannot prove that workspace A's rows stay invisible while acting in B.
 *
 * Skipped unless TEST_DATABASE_URL names a `*_test` database, so `npm test`
 * never touches an application database.
 */
const testUrl = process.env.TEST_DATABASE_URL ?? "";
const databaseName = testUrl.split("?")[0].split("/").pop() ?? "";
const enabled = testUrl.length > 0 && databaseName.endsWith("_test");
const describeDb = enabled ? describe : describe.skip;

const ORG_A = "iso-org-a";
const ORG_B = "iso-org-b";
const EVENT_A = "iso-evt-a";
const EVENT_B = "iso-evt-b";

const userA: JwtUser = { sub: "iso-a", email: "a@iso.test", role: "promoter", orgId: ORG_A };
const userB: JwtUser = { sub: "iso-b", email: "b@iso.test", role: "promoter", orgId: ORG_B };
// One person, two companies: the active workspace decides what they can see.
const dualInA: JwtUser = { sub: "iso-dual", email: "dual@iso.test", role: "promoter", orgId: ORG_A };
const dualInB: JwtUser = { sub: "iso-dual", email: "dual@iso.test", role: "promoter", orgId: ORG_B };
const doorA: JwtUser = { sub: "iso-door", email: "door@iso.test", role: "door", orgId: ORG_A };
// A second promoter on Company A's payroll: the queues and the chat are the
// workspace's, so this colleague must see the same nights as the owner.
const colleagueA: JwtUser = { sub: "iso-colleague", email: "colleague@iso.test", role: "promoter", orgId: ORG_A };

const config = { get: () => undefined } as never;
const noop = {} as never;

const events = new EventsService(config, noop, noop, noop);
const invoices = new InvoicesService(config, noop, noop);
const doorGigs = new DoorGigsService(noop, noop, config, noop);
const promotions = new PromotionsService();
const artists = new ArtistsService(config);
const djBookings = new DjBookingService(noop, config);
const groupChat = new GroupChatService();
const insights = new InsightsService();

function response() {
  const res = {
    headers: {} as Record<string, string>,
    body: "",
    setHeader(key: string, value: string) {
      this.headers[key] = value;
    },
    send(value: string) {
      this.body = value;
    },
  };
  return res;
}

const days = (n: number) => new Date(Date.now() + n * 86_400_000);

async function cleanup() {
  const iso = { startsWith: "iso-" };
  await prisma.payment.deleteMany({ where: { invoice: { id: iso } } });
  await prisma.invoice.deleteMany({ where: { id: iso } });
  await prisma.doorInvoice.deleteMany({ where: { id: iso } });
  await prisma.artistBooking.deleteMany({ where: { id: iso } });
  await prisma.doorBooking.deleteMany({ where: { id: iso } });
  await prisma.promotion.deleteMany({ where: { id: iso } });
  await prisma.guestList.deleteMany({ where: { id: iso } });
  await prisma.groupMessage.deleteMany({ where: { chat: { eventId: iso } } });
  await prisma.eventGroupChat.deleteMany({ where: { eventId: iso } });
  await prisma.event.deleteMany({ where: { id: iso } });
  await prisma.venue.deleteMany({ where: { id: iso } });
  await prisma.artistProfile.deleteMany({ where: { id: iso } });
  await prisma.doorProfile.deleteMany({ where: { id: iso } });
  await prisma.membership.deleteMany({ where: { id: iso } });
  await prisma.user.deleteMany({ where: { id: iso } });
  await prisma.organisation.deleteMany({ where: { id: iso } });
}

describeDb("Workspace isolation (database)", () => {
  beforeAll(async () => {
    await cleanup();

    await prisma.organisation.createMany({
      data: [
        { id: ORG_A, name: "Company A", slug: "iso-company-a" },
        { id: ORG_B, name: "Company B", slug: "iso-company-b" },
      ],
    });
    await prisma.user.createMany({
      data: [
        { id: "iso-a", email: "a@iso.test", name: "Owner A", role: "promoter" },
        { id: "iso-b", email: "b@iso.test", name: "Owner B", role: "promoter" },
        { id: "iso-dual", email: "dual@iso.test", name: "Dual Member", role: "promoter" },
        { id: "iso-door", email: "door@iso.test", name: "Door A", role: "door" },
        { id: "iso-colleague", email: "colleague@iso.test", name: "Colleague A", role: "promoter" },
        { id: "iso-door-b", email: "door-b@iso.test", name: "Door B", role: "door" },
        { id: "iso-artist", email: "artist@iso.test", name: "DJ A", role: "artist" },
        { id: "iso-guest-a", email: "guest-a@iso.test", name: "Guest A", role: "guest" },
        { id: "iso-guest-b", email: "guest-b@iso.test", name: "Guest B", role: "guest" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { id: "iso-mem-a", orgId: ORG_A, userId: "iso-a", role: "promoter" },
        { id: "iso-mem-b", orgId: ORG_B, userId: "iso-b", role: "promoter" },
        { id: "iso-mem-dual-a", orgId: ORG_A, userId: "iso-dual", role: "promoter" },
        { id: "iso-mem-dual-b", orgId: ORG_B, userId: "iso-dual", role: "promoter" },
        { id: "iso-mem-door-a", orgId: ORG_A, userId: "iso-door", role: "door" },
        { id: "iso-mem-colleague-a", orgId: ORG_A, userId: "iso-colleague", role: "promoter" },
        { id: "iso-mem-door-b", orgId: ORG_B, userId: "iso-door-b", role: "door" },
      ],
    });

    await prisma.venue.createMany({
      data: [
        { id: "iso-venue-a", name: "Room A", lat: -26.1, lng: 28.0, capacity: 200, orgId: ORG_A, managerId: "iso-a" },
        { id: "iso-venue-b", name: "Room B", lat: -26.2, lng: 28.1, capacity: 200, orgId: ORG_B, managerId: "iso-b" },
      ],
    });
    await prisma.event.createMany({
      data: [
        {
          id: EVENT_A,
          venueId: "iso-venue-a",
          promoterId: "iso-a",
          orgId: ORG_A,
          title: "Night A",
          date: days(10),
          capacity: 200,
          status: "approved",
          budget: 5000,
          djFeePerHour: 500,
          doorFee: 400,
        },
        {
          id: EVENT_B,
          venueId: "iso-venue-b",
          promoterId: "iso-b",
          orgId: ORG_B,
          title: "Night B",
          date: days(11),
          capacity: 200,
          status: "approved",
          budget: 9000,
          djFeePerHour: 900,
          doorFee: 800,
        },
      ],
    });

    await prisma.artistProfile.create({
      data: { id: "iso-aprof", userId: "iso-artist", stageName: "DJ ISO" },
    });
    await prisma.artistBooking.createMany({
      data: [
        {
          id: "iso-bk-a",
          eventId: EVENT_A,
          artistId: "iso-aprof",
          orgId: ORG_A,
          startAt: days(-2),
          endAt: days(-2),
          performanceFee: 1000,
          status: "completed",
        },
        {
          id: "iso-bk-b",
          eventId: EVENT_B,
          artistId: "iso-aprof",
          orgId: ORG_B,
          startAt: days(-1),
          endAt: days(-1),
          performanceFee: 2000,
          status: "completed",
        },
        {
          id: "iso-bk-b2",
          eventId: EVENT_B,
          artistId: "iso-aprof",
          orgId: ORG_B,
          startAt: days(5),
          endAt: days(5),
          performanceFee: 3000,
          status: "confirmed",
        },
      ],
    });
    await prisma.invoice.createMany({
      data: [
        { id: "iso-inv-a", artistId: "iso-aprof", bookingId: "iso-bk-a", venueId: "iso-venue-a", orgId: ORG_A, number: "ISO-A-1", status: "sent", total: 1000 },
        { id: "iso-inv-b", artistId: "iso-aprof", bookingId: "iso-bk-b", venueId: "iso-venue-b", orgId: ORG_B, number: "ISO-B-1", status: "sent", total: 2000 },
      ],
    });

    await prisma.doorProfile.createMany({
      data: [
        { id: "iso-dprof-a", userId: "iso-door" },
        { id: "iso-dprof-b", userId: "iso-door-b" },
      ],
    });
    await prisma.doorBooking.createMany({
      data: [
        { id: "iso-db-a", eventId: EVENT_A, profileId: "iso-dprof-a", fee: 400, status: "confirmed" },
        { id: "iso-db-b", eventId: EVENT_B, profileId: "iso-dprof-b", fee: 800, status: "confirmed" },
      ],
    });
    await prisma.doorInvoice.createMany({
      data: [
        { id: "iso-dinv-a", profileId: "iso-dprof-a", bookingId: "iso-db-a", venueId: "iso-venue-a", orgId: ORG_A, number: "ISO-D-A-1", status: "sent", total: 400 },
        { id: "iso-dinv-b", profileId: "iso-dprof-b", bookingId: "iso-db-b", venueId: "iso-venue-b", orgId: ORG_B, number: "ISO-D-B-1", status: "sent", total: 800 },
      ],
    });

    await prisma.promotion.createMany({
      data: [
        { id: "iso-promo-a", eventId: EVENT_A, orgId: ORG_A, code: "ISOA" },
        { id: "iso-promo-b", eventId: EVENT_B, orgId: ORG_B, code: "ISOB" },
      ],
    });
    await prisma.guestList.createMany({
      data: [
        { id: "iso-gl-a", eventId: EVENT_A, userId: "iso-guest-a", status: "checked_in" },
        { id: "iso-gl-b", eventId: EVENT_B, userId: "iso-guest-b", status: "checked_in" },
      ],
    });
  }, 60_000);

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  }, 60_000);

  describe("lists", () => {
    it("returns only the active workspace's nights", async () => {
      expect((await events.listForPromoter(userA)).map((e) => e.id)).toEqual([EVENT_A]);
      expect((await events.listForPromoter(userB)).map((e) => e.id)).toEqual([EVENT_B]);
    });

    it("does not leak the other workspace to a member of both", async () => {
      expect((await events.listForPromoter(dualInA)).map((e) => e.id)).toEqual([EVENT_A]);
      expect((await events.listForPromoter(dualInB)).map((e) => e.id)).toEqual([EVENT_B]);
    });

    it("lists only invoices owed by the workspace it is acting in", async () => {
      const a = await invoices.received(userA);
      expect(a.map((r) => r.number).sort()).toEqual(["ISO-A-1", "ISO-D-A-1"]);

      const dualB = await invoices.received(dualInB);
      expect(dualB.map((r) => r.number).sort()).toEqual(["ISO-B-1", "ISO-D-B-1"]);
    });

    it("refuses another workspace's promotion list", async () => {
      await expect(promotions.listForEvent(userA, EVENT_B)).rejects.toBeInstanceOf(NotFoundException);
      expect((await promotions.listForEvent(userA, EVENT_A)).map((p) => p.code)).toEqual(["ISOA"]);
    });
  });

  describe("detail pages", () => {
    it("strips fees, budget and the guest list from another workspace's night", async () => {
      const detail = await events.detail(EVENT_B, userA);
      expect(detail.id).toBe(EVENT_B);
      expect((detail as Record<string, unknown>).budget).toBeUndefined();
      expect((detail as Record<string, unknown>).djFeePerHour).toBeUndefined();
      expect((detail as Record<string, unknown>).doorFee).toBeUndefined();
      expect(detail.guestLists).toBeUndefined();
    });

    it("refuses to print another workspace's DJ invoice", async () => {
      await expect(invoices.renderHtml(userA, "iso-inv-b")).rejects.toBeInstanceOf(ForbiddenException);
      await expect(invoices.markPaid(userA, "iso-inv-b")).rejects.toBeInstanceOf(ForbiddenException);
      await expect(invoices.renderHtml(userA, "iso-inv-a")).resolves.toContain("ISO-A-1");
    });

    it("refuses to print another workspace's door invoice", async () => {
      await expect(doorGigs.renderInvoice(userA, "iso-dinv-b")).rejects.toBeInstanceOf(ForbiddenException);
      await expect(doorGigs.markInvoicePaid(userA, "iso-dinv-b")).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe("exports", () => {
    it("exports only the acting workspace's statement", async () => {
      const res = response();
      await invoices.statementCsv(userA, res as never);
      expect(res.body).toContain("ISO-A-1");
      expect(res.body).toContain("ISO-D-A-1");
      expect(res.body).not.toContain("ISO-B-1");
      expect(res.body).not.toContain("ISO-D-B-1");
    });

    it("refuses to export another workspace's event statement", async () => {
      await expect(invoices.statementCsv(userA, response() as never, EVENT_B)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe("DJ directory", () => {
    it("shows a DJ's booking history only for the workspace that booked them", async () => {
      const detail = await artists.artistDetail(userA, "iso-aprof");
      expect(detail.bookings.map((b) => b.id)).toEqual(["iso-bk-a"]);
      expect(detail.bookings.some((b) => b.id === "iso-bk-b2")).toBe(false);
    });

    it("keeps another workspace's confirmed gigs out of the roster", async () => {
      const inA = (await artists.roster(userA)).find((a) => a.id === "iso-aprof")!;
      expect(inA.confirmedGigs).toBe(0);
      expect(inA.upcomingGigs).toEqual([]);

      const inB = (await artists.roster(userB)).find((a) => a.id === "iso-aprof")!;
      expect(inB.confirmedGigs).toBe(1);
      expect(inB.upcomingGigs.map((g) => g.event.title)).toEqual(["Night B"]);
    });
  });

  describe("insights", () => {
    it("only reports guests who checked in to the acting workspace", async () => {
      const report = await insights.ltv(userA);
      expect(report.topGuests.map((g) => g.email)).toEqual(["guest-a@iso.test"]);
      expect(report.topGuests.some((g) => g.email === "guest-b@iso.test")).toBe(false);
    });
  });

  describe("colleagues in one workspace", () => {
    it("gives a colleague the workspace's DJ applications, and only those", async () => {
      const rows = await djBookings.applications(colleagueA);
      expect(rows.map((b) => b.id)).toContain("iso-bk-a");
      expect(rows.map((b) => b.eventId)).not.toContain(EVENT_B);
    });

    it("does not surface a night owned in another workspace", async () => {
      // `iso-dual` owns Night A but is acting in Company B: B's queue is theirs,
      // A's is not.
      const dj = await djBookings.applications(dualInB);
      expect(dj.map((b) => b.id)).not.toContain("iso-bk-a");
      expect(dj.every((b) => b.eventId === EVENT_B)).toBe(true);

      const door = await doorGigs.applications(dualInB);
      expect(door.map((b) => b.id)).not.toContain("iso-db-a");
      expect(door.every((b) => b.eventId === EVENT_B)).toBe(true);
    });

    it("settles the workspace's nights for a colleague, not another workspace's", async () => {
      const inA = await artists.settlements(colleagueA);
      expect(inA.events.map((e) => e.id)).toEqual([EVENT_A]);

      const inB = await artists.settlements(dualInB);
      expect(inB.events.map((e) => e.id)).toEqual([EVENT_B]);
    });

    it("gives a colleague the workspace's door queue and statements", async () => {
      const queue = await doorGigs.applications(colleagueA);
      expect(queue.map((b) => b.id)).toContain("iso-db-a");
      expect(queue.map((b) => b.eventId)).not.toContain(EVENT_B);

      expect((await doorGigs.promoterStatements(colleagueA)).hosts.map((h) => h.id)).toEqual([
        "iso-dprof-a",
      ]);
      // Acting in B shows B's host, never the one A hired.
      expect((await doorGigs.promoterStatements(dualInB)).hosts.map((h) => h.id)).toEqual([
        "iso-dprof-b",
      ]);
    });

    it("opens the night chat to the workspace but not to another one", async () => {
      await expect(groupChat.messages(colleagueA, EVENT_A)).resolves.toMatchObject({ chatId: expect.any(String) });
      await expect(groupChat.messages(dualInB, EVENT_A)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("refuses to decide another workspace's applications", async () => {
      await expect(djBookings.decide(dualInB, "iso-bk-a", { confirm: false })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(doorGigs.decide(dualInB, "iso-db-a", false)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe("door access", () => {
    it("lists only the nights the door host is actually working", async () => {
      expect((await events.listForPromoter(doorA)).map((e) => e.id)).toEqual([EVENT_A]);
    });

    it("reads the guest list of their own night but not another company's", async () => {
      const own = await events.guestList(doorA, EVENT_A);
      expect(own.map((g) => g.name)).toEqual(["Guest A"]);

      await expect(events.guestList(doorA, EVENT_B)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it("cannot check in a guest on a night they hold no shift", async () => {
      await expect(events.checkInGuest(doorA, EVENT_B, "iso-gl-b")).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
