import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import { PlatformService } from "./platform.service";

jest.mock("@essentials/db", () => ({
  prisma: {
    membership: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    organisation: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    user: { findUnique: jest.fn(), findMany: jest.fn() },
    venue: { count: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    event: { count: jest.fn(), findMany: jest.fn() },
    invoice: { findMany: jest.fn() },
    artistBooking: { count: jest.fn() },
    ticketTier: { count: jest.fn() },
  },
  ArtistBookingStatus: { confirmed: "confirmed", completed: "completed" },
  EventStatus: { cancelled: "cancelled", approved: "approved", live: "live" },
}));

const db = prisma as unknown as {
  membership: {
    findMany: jest.Mock;
    findUnique: jest.Mock;
    upsert: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
    deleteMany: jest.Mock;
  };
  organisation: {
    findUnique: jest.Mock;
    findMany: jest.Mock;
    create: jest.Mock;
  };
  user: { findUnique: jest.Mock; findMany: jest.Mock };
  venue: { count: jest.Mock; findMany: jest.Mock; findFirst: jest.Mock; update: jest.Mock };
  event: { count: jest.Mock; findMany: jest.Mock };
  invoice: { findMany: jest.Mock };
  artistBooking: { count: jest.Mock };
  ticketTier: { count: jest.Mock };
};

const org = (id: string, name = id, slug = id, kind = "promoter") => ({ id, name, slug, kind });
const membership = (organisation: ReturnType<typeof org>, role = "promoter") => ({
  organisation,
  role,
});

/** A unique-constraint error as Prisma reports it. */
const uniqueViolation = () => Object.assign(new Error("unique"), { code: "P2002" });

function service() {
  return new PlatformService();
}

beforeEach(() => {
  jest.clearAllMocks();
  db.membership.findMany.mockResolvedValue([]);
  db.membership.findUnique.mockResolvedValue(null);
  db.membership.upsert.mockImplementation(({ create }: { create: unknown }) => create);
  db.membership.updateMany.mockResolvedValue({ count: 1 });
  db.membership.deleteMany.mockResolvedValue({ count: 1 });
  db.organisation.findUnique.mockResolvedValue(null);
  db.organisation.findMany.mockResolvedValue([]);
  db.organisation.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
    id: "org-new",
    ...data,
  }));
  db.user.findUnique.mockResolvedValue(null);
  db.user.findMany.mockResolvedValue([]);
  db.venue.count.mockResolvedValue(0);
  db.venue.findMany.mockResolvedValue([]);
  db.venue.findFirst.mockResolvedValue(null);
  db.venue.update.mockImplementation(({ data }: { data: Record<string, unknown> }) => data);
  db.event.count.mockResolvedValue(0);
  db.event.findMany.mockResolvedValue([]);
  db.invoice.findMany.mockResolvedValue([]);
  db.artistBooking.count.mockResolvedValue(0);
});

describe("PlatformService.organisationsFor", () => {
  it("maps memberships and memoises the lookup", async () => {
    db.membership.findMany.mockResolvedValue([membership(org("org-1"), "promoter")]);
    const platform = service();

    await expect(platform.organisationsFor("user-1")).resolves.toEqual([
      { id: "org-1", name: "org-1", slug: "org-1", kind: "promoter", role: "promoter" },
    ]);
    await platform.organisationsFor("user-1");

    expect(db.membership.findMany).toHaveBeenCalledTimes(1);
  });

  it("re-reads after invalidation so a new membership applies at once", async () => {
    const platform = service();
    db.membership.findMany.mockResolvedValue([membership(org("org-1"))]);

    await platform.organisationsFor("user-1");
    platform.invalidate("user-1");
    await platform.organisationsFor("user-1");

    expect(db.membership.findMany).toHaveBeenCalledTimes(2);
  });
});

describe("PlatformService.activeOrg", () => {
  it("returns the role the account holds in the workspace it acts in", async () => {
    db.membership.findMany.mockResolvedValue([
      membership(org("org-1"), "venue_manager"),
      membership(org("org-2"), "promoter"),
    ]);

    await expect(service().activeOrg("user-1", "promoter", "a@b.c", "org-2")).resolves.toEqual({
      orgId: "org-2",
      role: "promoter",
    });
  });

  it("returns a null role when the workspace has no membership row", async () => {
    db.membership.findMany.mockResolvedValue([]);
    db.organisation.findUnique.mockResolvedValue({ id: "org-sonus", kind: "platform" });

    await expect(service().activeOrg("admin-1", "admin", "a@b.c")).resolves.toEqual({
      orgId: "org-sonus",
      role: null,
    });
  });
});

describe("PlatformService.activeOrgId", () => {
  it("accepts a requested workspace only when the account is a member", async () => {
    db.membership.findMany.mockResolvedValue([
      membership(org("org-1")),
      membership(org("org-2")),
    ]);
    const platform = service();

    await expect(platform.activeOrgId("user-1", "promoter", "a@b.c", "org-2")).resolves.toBe(
      "org-2",
    );
    await expect(platform.activeOrgId("user-1", "promoter", "a@b.c", "org-other")).resolves.toBe(
      "org-1",
    );
  });

  it("falls back to the first workspace without a header", async () => {
    db.membership.findMany.mockResolvedValue([membership(org("org-1"))]);

    await expect(service().activeOrgId("user-1", "promoter", "a@b.c")).resolves.toBe("org-1");
  });

  it("creates a personal workspace for a promoter with no membership", async () => {
    db.organisation.findUnique.mockResolvedValue(null);

    await expect(service().activeOrgId("user-42", "promoter", "dj.kay@example.com")).resolves.toBe(
      "org-new",
    );

    expect(db.organisation.create).toHaveBeenCalledWith({
      data: { name: "dj kay Presents", slug: "promoter-user-42", kind: "promoter" },
    });
    expect(db.membership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId_userId: { orgId: "org-new", userId: "user-42" } },
        create: { orgId: "org-new", userId: "user-42", role: "promoter" },
      }),
    );
  });

  it("reuses an existing personal workspace and repairs its missing membership", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-existing", "Kay Presents", "promoter-user-42"));

    await expect(service().activeOrgId("user-42", "promoter", "dj.kay@example.com")).resolves.toBe(
      "org-existing",
    );
    expect(db.organisation.create).not.toHaveBeenCalled();
    expect(db.membership.upsert).toHaveBeenCalled();
  });

  it("puts an admin with no membership in the platform workspace", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-sonus", "SONUS", "sonus", "platform"));

    await expect(service().activeOrgId("admin-1", "admin", "admin@sonus.example")).resolves.toBe(
      "org-sonus",
    );
    expect(db.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "admin-1" } }),
    );
  });

  it("creates the platform workspace when it is missing", async () => {
    db.organisation.findUnique.mockResolvedValue(null);

    await expect(service().activeOrgId("admin-1", "admin", "admin@sonus.example")).resolves.toBe(
      "org-sonus",
    );
    expect(db.organisation.create).toHaveBeenCalledWith({
      data: { id: "org-sonus", name: "SONUS", slug: "sonus", kind: "platform" },
    });
  });

  it("prefers a promoter workspace over platform staff access", async () => {
    db.membership.findMany.mockResolvedValue([
      membership(org("org-sonus", "SONUS", "sonus", "platform"), "admin"),
      membership(org("org-customer", "Customer", "customer", "promoter"), "promoter"),
    ]);

    await expect(service().activeOrgId("user-1", "promoter", "a@b.c")).resolves.toBe(
      "org-customer",
    );
  });

  it("gives a promoter with only staff access their own workspace", async () => {
    db.membership.findMany.mockResolvedValue([
      membership(org("org-sonus", "SONUS", "sonus", "platform"), "venue_manager"),
    ]);

    await expect(service().activeOrgId("user-42", "promoter", "dj@example.com")).resolves.toBe(
      "org-new",
    );
    expect(db.organisation.create).toHaveBeenCalledWith({
      data: { name: "dj Presents", slug: "promoter-user-42", kind: "promoter" },
    });
  });

  it("leaves guests and DJs without a workspace", async () => {
    await expect(service().activeOrgId("guest-1", "guest", "g@example.com")).resolves.toBeNull();
    await expect(service().activeOrgId("dj-1", "artist", "dj@example.com")).resolves.toBeNull();
    expect(db.organisation.create).not.toHaveBeenCalled();
  });
});

describe("PlatformService.context", () => {
  it("lets an admin see every workspace while members see their own", async () => {
    db.membership.findMany.mockResolvedValue([membership(org("org-1"), "promoter")]);
    db.organisation.findMany.mockResolvedValue([
      org("org-1", "One"),
      org("org-2", "Two"),
    ]);
    db.organisation.findUnique.mockResolvedValue(org("org-sonus", "SONUS", "sonus", "platform"));

    const admin = await service().context("admin-1", "admin", "admin@sonus.example", "org-2");
    expect(admin.active?.id).toBe("org-2");
    expect(admin.organisations.map((o) => o.id)).toEqual(["org-1", "org-2"]);

    db.membership.findMany.mockResolvedValue([membership(org("org-1"), "promoter")]);
    const promoter = await service().context("user-1", "promoter", "a@b.c");
    expect(promoter.active?.id).toBe("org-1");
    expect(promoter.organisations.map((o) => o.id)).toEqual(["org-1"]);
  });
});

describe("PlatformService.onboarding", () => {
  const promoter = {
    sub: "user-1",
    email: "promoter@example.com",
    role: "promoter" as const,
    orgId: "org-1",
  };

  it("reports every step from the workspace's live setup", async () => {
    db.organisation.findUnique.mockResolvedValue({
      id: "org-1",
      name: "Nightshift",
      slug: "nightshift",
    });
    db.venue.count.mockResolvedValue(1);
    db.event.count
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(1);
    db.artistBooking.count.mockResolvedValue(1);

    await expect(service().onboarding(promoter)).resolves.toEqual({
      organisation: { id: "org-1", name: "Nightshift", slug: "nightshift" },
      steps: {
        venue: true,
        event: true,
        slots: true,
        lineup: true,
        published: true,
        sale: true,
      },
      complete: true,
    });
  });

  it("returns an incomplete checklist scoped to the workspace or the owner", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1", "New", "new"));
    db.event.count.mockResolvedValue(0);

    await expect(service().onboarding(promoter)).resolves.toMatchObject({
      steps: {
        venue: false,
        event: false,
        slots: false,
        lineup: false,
        published: false,
        sale: false,
      },
      complete: false,
    });
    // The workspace plus the account's own legacy rows — never a bare
    // `promoterId` union, which would follow a dual member into another org.
    const scope = { OR: [{ orgId: "org-1" }, { orgId: null, promoterId: "user-1" }] };
    expect(db.venue.count).toHaveBeenCalledWith({
      where: { OR: [{ orgId: "org-1" }, { orgId: null, managerId: "user-1" }] },
    });
    expect(db.event.count).toHaveBeenNthCalledWith(1, { where: scope });
    expect(db.event.count).toHaveBeenNthCalledWith(4, {
      where: { AND: [scope, { firstSaleAt: { not: null } }] },
    });
    expect(db.artistBooking.count).toHaveBeenCalledWith({
      where: {
        status: { in: ["confirmed", "completed"] },
        event: scope,
      },
    });
  });

  it("counts a night at an existing venue as venue setup", async () => {
    db.venue.count.mockResolvedValue(0);
    db.event.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);

    await expect(service().onboarding(promoter)).resolves.toMatchObject({
      steps: { venue: true, event: true, slots: false, lineup: false, published: false, sale: false },
    });
  });

  it("refuses accounts that are not promoters", async () => {
    await expect(
      service().onboarding({ ...promoter, role: "admin" }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.event.count).not.toHaveBeenCalled();
  });
});

describe("PlatformService.attachNewUser", () => {
  it("does not create a second workspace for someone who already has one", async () => {
    db.membership.findMany.mockResolvedValue([membership(org("org-1"), "promoter")]);

    const attached = await service().attachNewUser("user-1", "a@b.c", "promoter", "Ignored");

    expect(attached).toMatchObject({ id: "org-1" });
    expect(db.organisation.create).not.toHaveBeenCalled();
    expect(db.membership.upsert).not.toHaveBeenCalled();
  });

  it("uses the supplied name for a new promoter workspace", async () => {
    db.organisation.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => ({
      id: "org-1",
      ...data,
    }));

    await service().attachNewUser("user-1", "a@b.c", "promoter", "  Nightshift  ");

    expect(db.organisation.create).toHaveBeenCalledWith({
      data: { name: "Nightshift", slug: "nightshift", kind: "promoter" },
    });
  });

  it("defaults the name from the email local part", async () => {
    await service().attachNewUser("user-1", "sipho.dlamini@example.com", "promoter");

    expect(db.organisation.create).toHaveBeenCalledWith({
      data: { name: "sipho dlamini Presents", slug: "sipho-dlamini-presents", kind: "promoter" },
    });
  });

  it("retries with a suffix when the workspace slug is taken", async () => {
    db.organisation.create
      .mockRejectedValueOnce(uniqueViolation())
      .mockImplementationOnce(({ data }: { data: Record<string, unknown> }) => ({
        id: "org-2",
        ...data,
      }));

    await service().attachNewUser("user-1", "a@b.c", "promoter", "Nightshift");

    expect(db.organisation.create).toHaveBeenNthCalledWith(2, {
      data: { name: "Nightshift", slug: "nightshift-2", kind: "promoter" },
    });
  });

  it("moves a promoter with staff access into the platform workspace", async () => {
    db.membership.findMany.mockResolvedValue([
      membership(org("org-customer", "Customer", "customer", "promoter"), "promoter"),
    ]);
    db.organisation.findUnique.mockResolvedValue(org("org-sonus", "SONUS", "sonus", "platform"));

    const attached = await service().attachNewUser("user-1", "staff@sonus.example", "admin");

    expect(attached).toMatchObject({ id: "org-sonus" });
    expect(db.membership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { orgId: "org-sonus", userId: "user-1", role: "admin" },
      }),
    );
  });

  it("puts admins and venue staff in the platform workspace", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-sonus", "SONUS", "sonus", "platform"));

    await service().attachNewUser("user-1", "staff@sonus.example", "venue_manager");

    expect(db.membership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { orgId: "org-sonus", userId: "user-1", role: "venue_manager" },
      }),
    );
  });

  it("leaves guests and DJs unattached", async () => {
    await expect(service().attachNewUser("user-1", "a@b.c", "artist")).resolves.toBeNull();
    expect(db.organisation.create).not.toHaveBeenCalled();
  });
});

describe("PlatformService membership administration", () => {
  it("accepts a workspace role that differs from the platform role", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    db.user.findUnique.mockResolvedValue({ id: "user-1", email: "a@b.c", role: "promoter" });

    await service().addMember("org-1", "a@b.c", "venue_manager");

    expect(db.membership.upsert).toHaveBeenCalledWith({
      where: { orgId_userId: { orgId: "org-1", userId: "user-1" } },
      update: { role: "venue_manager" },
      create: { orgId: "org-1", userId: "user-1", role: "venue_manager" },
    });
  });

  it("refuses to grant the platform admin role through a membership", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    db.user.findUnique.mockResolvedValue({ id: "user-1", email: "a@b.c", role: "promoter" });

    await expect(service().addMember("org-1", "a@b.c", "admin")).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.membership.upsert).not.toHaveBeenCalled();
  });

  it("adds a matching account and invalidates its cached workspace list", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    db.user.findUnique.mockResolvedValue({ id: "user-1", email: "a@b.c", role: "promoter" });
    db.membership.findMany.mockResolvedValue([membership(org("org-1"))]);
    const platform = service();
    await platform.organisationsFor("user-1");

    await platform.addMember("org-1", "a@b.c", "promoter");

    expect(db.membership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { orgId: "org-1", userId: "user-1", role: "promoter" },
      }),
    );
    await platform.organisationsFor("user-1");
    expect(db.membership.findMany).toHaveBeenCalledTimes(2);
  });

  it("rejects an unknown workspace", async () => {
    await expect(service().addMember("missing", "a@b.c", "promoter")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service().removeMember("missing", "user-1")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe("PlatformService.setMemberRole", () => {
  const row = (role = "venue_manager") => ({
    role,
    createdAt: new Date("2026-01-02T00:00:00.000Z"),
    user: { id: "user-1", email: "a@b.c", name: "A", role: "promoter" },
  });

  it("changes one membership and leaves the account role alone", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.membership.update.mockResolvedValue(row());

    await expect(service().setMemberRole("org-1", "user-1", "venue_manager")).resolves.toEqual({
      userId: "user-1",
      email: "a@b.c",
      name: "A",
      role: "venue_manager",
      platformRole: "promoter",
      joinedAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    expect(db.membership.update).toHaveBeenCalledWith({
      where: { orgId_userId: { orgId: "org-1", userId: "user-1" } },
      data: { role: "venue_manager" },
      include: { user: { select: { id: true, email: true, name: true, role: true } } },
    });
  });

  it("invalidates the cached workspace role so the next request sees it", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.membership.update.mockResolvedValue(row("door"));
    db.membership.findMany.mockResolvedValue([membership(org("org-1"))]);
    const platform = service();
    await platform.organisationsFor("user-1");

    await platform.setMemberRole("org-1", "user-1", "door");
    await platform.organisationsFor("user-1");

    expect(db.membership.findMany).toHaveBeenCalledTimes(2);
  });

  it("refuses to grant the platform admin role through a membership", async () => {
    await expect(service().setMemberRole("org-1", "user-1", "admin")).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.organisation.findUnique).not.toHaveBeenCalled();
    expect(db.membership.update).not.toHaveBeenCalled();
  });

  it("rejects an unknown workspace or a person who is not a member", async () => {
    await expect(service().setMemberRole("missing", "user-1", "guest")).rejects.toBeInstanceOf(
      NotFoundException,
    );

    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    await expect(service().setMemberRole("org-1", "user-9", "guest")).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.membership.update).not.toHaveBeenCalled();
  });
});

describe("PlatformService role sync", () => {
  it("rewrites every membership when an account is demoted", async () => {
    await service().syncRole("user-1", "a@b.c", "guest");

    // A demoted promoter must stop being reported as one, and must not be given
    // a workspace it cannot use.
    expect(db.membership.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      data: { role: "guest" },
    });
    expect(db.membership.upsert).not.toHaveBeenCalled();
  });

  it("gives a promoted promoter a workspace membership with the new role", async () => {
    await service().syncRole("user-1", "jane.doe@example.com", "promoter");

    expect(db.membership.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      data: { role: "promoter" },
    });
    expect(db.membership.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ userId: "user-1", role: "promoter" }),
      }),
    );
    expect(db.organisation.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ name: "jane doe Presents" }) }),
    );
  });
});

describe("PlatformService workspace deletion", () => {
  beforeEach(() => jest.clearAllMocks());

  it("refuses to delete the platform workspace", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-sonus", "SONUS", "sonus", "platform"));

    await expect(service().removeOrganisation("org-sonus", "SONUS")).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("refuses without the workspace name typed exactly", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1", "thecurator Presents"));

    await expect(service().removeOrganisation("org-1", "thecurator")).rejects.toThrow(
      /Type the workspace name exactly/,
    );
  });

  it("reports a workspace that does not exist", async () => {
    db.organisation.findUnique.mockResolvedValue(null);

    await expect(service().removeOrganisation("org-missing", "x")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe("PlatformService workspace detail", () => {
  it("returns the workspace's people, rooms, nights and invoices", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1", "ESSENTIALS", "essentials"));
    db.venue.findMany.mockResolvedValue([
      {
        id: "venue-1",
        name: "Opium Lounge",
        address: "12 Coburn St",
        capacity: 700,
        manager: { id: "admin-1", name: null, email: "admin@essentialsedm.com" },
      },
    ]);
    db.event.findMany.mockResolvedValue([
      {
        id: "event-1",
        title: "Moya",
        date: new Date("2026-11-27T20:00:00Z"),
        status: "approved",
        venue: { name: "Opium Lounge" },
        _count: { artistBookings: 2, guestLists: 1 },
      },
    ]);
    db.invoice.findMany.mockResolvedValue([
      {
        id: "invoice-1",
        number: "ESS-1",
        status: "sent",
        total: 500,
        venue: { name: "Opium Lounge" },
        artist: { stageName: "Luminyt" },
      },
    ]);
    db.membership.findMany
      .mockResolvedValueOnce([
        {
          role: "artist",
          createdAt: new Date("2026-11-01T00:00:00Z"),
          user: {
            id: "artist-1",
            name: null,
            email: "dj@example.test",
            artistProfile: { stageName: "Luminyt" },
          },
        },
      ])
      .mockResolvedValueOnce([
        { user: { id: "promoter-1", name: "thecurator", email: "curator@example.test" } },
      ]);
    db.user.findMany.mockResolvedValue([
      { id: "admin-1", name: null, email: "admin@essentialsedm.com" },
    ]);

    const detail = await service().workspaceDetail("org-1");

    expect(detail.organisation).toEqual({
      id: "org-1",
      name: "ESSENTIALS",
      slug: "essentials",
      kind: "promoter",
    });
    expect(detail.artists).toEqual([
      {
        id: "artist-1",
        name: "Luminyt",
        email: "dj@example.test",
        role: "artist",
        joinedAt: new Date("2026-11-01T00:00:00Z"),
      },
    ]);
    expect(detail.doorStaff).toEqual([]);
    expect(detail.managers).toEqual([
      { id: "promoter-1", name: "thecurator", email: "curator@example.test" },
      { id: "admin-1", name: null, email: "admin@essentialsedm.com" },
    ]);
    expect(detail.venues[0].manager?.email).toBe("admin@essentialsedm.com");
    expect(detail.events[0]._count).toEqual({ artistBookings: 2, guestLists: 1 });
    expect(detail.invoices[0].artist).toEqual({ stageName: "Luminyt" });
  });

  it("scopes every query to the workspace and reports a missing one", async () => {
    db.organisation.findUnique.mockResolvedValue(org("org-1"));
    await service().workspaceDetail("org-1");

    expect(db.venue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-1" } }),
    );
    expect(db.event.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-1" } }),
    );
    expect(db.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { orgId: "org-1" } }),
    );

    db.organisation.findUnique.mockResolvedValue(null);
    await expect(service().workspaceDetail("org-missing")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe("PlatformService venue manager", () => {
  it("hands a venue to an account that belongs to the workspace", async () => {
    db.venue.findFirst.mockResolvedValue({ id: "venue-1", orgId: "org-1" });
    db.user.findUnique.mockResolvedValue({
      id: "user-1",
      role: "door",
      memberships: [{ role: "door" }],
    });
    db.venue.update.mockResolvedValue({
      id: "venue-1",
      name: "Opium Lounge",
      manager: { id: "user-1", name: null, email: "door@example.test" },
    });

    await expect(service().setVenueManager("org-1", "venue-1", "user-1")).resolves.toEqual({
      id: "venue-1",
      name: "Opium Lounge",
      manager: { id: "user-1", name: null, email: "door@example.test" },
    });
    expect(db.venue.update).toHaveBeenCalledWith({
      where: { id: "venue-1" },
      data: { managerId: "user-1" },
      select: {
        id: true,
        name: true,
        manager: { select: { id: true, name: true, email: true } },
      },
    });
  });

  it("allows a platform admin who is not a member of the workspace", async () => {
    db.venue.findFirst.mockResolvedValue({ id: "venue-1", orgId: "org-1" });
    db.user.findUnique.mockResolvedValue({ id: "admin-1", role: "admin", memberships: [] });
    db.venue.update.mockResolvedValue({ id: "venue-1", name: "Opium Lounge", manager: null });

    await service().setVenueManager("org-1", "venue-1", "admin-1");

    expect(db.venue.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { managerId: "admin-1" } }),
    );
  });

  it("refuses an account from another workspace", async () => {
    db.venue.findFirst.mockResolvedValue({ id: "venue-1", orgId: "org-1" });
    db.user.findUnique.mockResolvedValue({ id: "guest-1", role: "guest", memberships: [] });

    await expect(service().setVenueManager("org-1", "venue-1", "guest-1")).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.venue.update).not.toHaveBeenCalled();
  });

  it("refuses a venue that belongs to another workspace", async () => {
    db.venue.findFirst.mockResolvedValue(null);

    await expect(service().setVenueManager("org-1", "venue-other", null)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.venue.update).not.toHaveBeenCalled();
  });

  it("unassigns a venue when the manager is cleared", async () => {
    db.venue.findFirst.mockResolvedValue({ id: "venue-1", orgId: "org-1" });
    db.venue.update.mockResolvedValue({ id: "venue-1", name: "Opium Lounge", manager: null });

    await service().setVenueManager("org-1", "venue-1", null);

    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(db.venue.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { managerId: null } }),
    );
  });
});
