import { ConflictException, ForbiddenException, GoneException } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { InviteService } from "./invite.service";

jest.mock("@essentials/db", () => ({
  prisma: {
    workspaceInvite: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    membership: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    organisation: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  },
}));

const db = prisma as unknown as {
  workspaceInvite: {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    findUnique: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
  membership: { findUnique: jest.Mock; create: jest.Mock };
  organisation: { findUnique: jest.Mock };
  user: { findUnique: jest.Mock };
  $transaction: jest.Mock;
};

const mail = { send: jest.fn() };
const platform = { invalidate: jest.fn() };
const config = { get: jest.fn() } as unknown as ConfigService;

const DAY = 24 * 60 * 60 * 1000;

const org = { id: "org-1", name: "Nightshift Presents", slug: "nightshift", kind: "promoter" };

const invite = (over: Record<string, unknown> = {}) => ({
  id: "inv-1",
  orgId: "org-1",
  email: "sam@nightshift.example",
  role: "door",
  tokenHash: "hash",
  invitedBy: "user-owner",
  expiresAt: new Date(Date.now() + 7 * DAY),
  acceptedAt: null,
  acceptedBy: null,
  revokedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

const user = (over: Partial<JwtUser> = {}): JwtUser => ({
  sub: "user-sam",
  email: "sam@nightshift.example",
  role: "guest",
  ...over,
});

const owner = user({ sub: "user-owner", email: "owner@nightshift.example", role: "promoter" });

function service() {
  return new InviteService(mail as never, platform as never, config);
}

beforeEach(() => {
  jest.clearAllMocks();
  db.workspaceInvite.findFirst.mockResolvedValue(null);
  db.workspaceInvite.findMany.mockResolvedValue([]);
  db.workspaceInvite.findUnique.mockResolvedValue(null);
  db.workspaceInvite.updateMany.mockResolvedValue({ count: 1 });
  db.membership.findUnique.mockResolvedValue(null);
  db.membership.create.mockResolvedValue({});
  db.organisation.findUnique.mockResolvedValue(org);
  db.user.findUnique.mockResolvedValue(null);
  db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
  mail.send.mockResolvedValue(true);
});

describe("InviteService.preview", () => {
  it("masks the invited address and never returns the token", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({
      ...invite(),
      organisation: { name: org.name, slug: org.slug },
      inviter: { name: "Thandi", email: "owner@nightshift.example" },
    });

    const preview = await service().preview("raw-token");

    expect(preview.organisation).toEqual({ name: org.name, slug: org.slug });
    expect(preview.email).toBe("s•••@nightshift.example");
    expect(preview).not.toHaveProperty("tokenHash");
  });

  it.each([
    ["unknown", null],
    ["expired", invite({ expiresAt: new Date(Date.now() - DAY) })],
    ["revoked", invite({ revokedAt: new Date() })],
    ["accepted", invite({ acceptedAt: new Date(), acceptedBy: "user-sam" })],
  ])("answers 410 for a link that is %s", async (_label, row) => {
    db.workspaceInvite.findUnique.mockResolvedValue(row);

    await expect(service().preview("raw-token")).rejects.toBeInstanceOf(GoneException);
  });
});

describe("InviteService.accept", () => {
  it("refuses an account whose email differs and creates no membership", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({
      ...invite(),
      organisation: org,
    });

    const wrong = user({ sub: "user-other", email: "other@example.com" });
    await expect(service().accept(wrong, "inv-1")).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.membership.create).not.toHaveBeenCalled();
    expect(platform.invalidate).not.toHaveBeenCalled();
  });

  it("creates the membership with the invited role and clears the cache", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({ ...invite(), organisation: org });

    const result = await service().accept(user(), "inv-1");

    expect(db.workspaceInvite.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: "inv-1", acceptedAt: null }) }),
    );
    expect(db.membership.create).toHaveBeenCalledWith({
      data: { orgId: "org-1", userId: "user-sam", role: "door" },
    });
    expect(platform.invalidate).toHaveBeenCalledWith("user-sam");
    expect(result).toMatchObject({ alreadyMember: false, role: "door", activeOrgId: "org-1" });
  });

  it("keeps the role an existing member already holds", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({ ...invite(), organisation: org });
    db.membership.findUnique.mockResolvedValue({ id: "mem-1", role: "promoter" });

    const result = await service().accept(user(), "inv-1");

    expect(db.membership.create).not.toHaveBeenCalled();
    expect(result.alreadyMember).toBe(true);
  });

  it("is idempotent for the account that already used the link", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({
      ...invite({ acceptedAt: new Date(), acceptedBy: "user-sam" }),
      organisation: org,
    });

    const result = await service().accept(user(), "inv-1");

    // Opening the link twice is not an error: the token is spent, so nothing is
    // re-claimed, and the membership is restored if someone removed it since.
    expect(db.workspaceInvite.updateMany).not.toHaveBeenCalled();
    expect(db.membership.create).toHaveBeenCalled();
    expect(result.alreadyMember).toBe(false);
  });

  it("refuses a link another account already used", async () => {
    db.workspaceInvite.findUnique.mockResolvedValue({
      ...invite({ acceptedAt: new Date(), acceptedBy: "user-other" }),
      organisation: org,
    });

    await expect(service().accept(user(), "inv-1")).rejects.toBeInstanceOf(ConflictException);
    expect(db.membership.create).not.toHaveBeenCalled();
  });

  it("loses the race without error when the same account won it", async () => {
    db.workspaceInvite.findUnique.mockResolvedValueOnce({ ...invite(), organisation: org });
    db.workspaceInvite.updateMany.mockResolvedValue({ count: 0 });
    db.workspaceInvite.findUnique.mockResolvedValueOnce(invite({ acceptedBy: "user-sam" }));

    const result = await service().accept(user(), "inv-1");

    expect(result.alreadyMember).toBe(true);
    expect(db.membership.create).not.toHaveBeenCalled();
  });

  it("answers 410 when another request took the link first", async () => {
    db.workspaceInvite.findUnique.mockResolvedValueOnce({ ...invite(), organisation: org });
    db.workspaceInvite.updateMany.mockResolvedValue({ count: 0 });
    db.workspaceInvite.findUnique.mockResolvedValueOnce(invite({ acceptedBy: "user-other" }));

    await expect(service().accept(user(), "inv-1")).rejects.toBeInstanceOf(GoneException);
  });
});

describe("InviteService.resend", () => {
  it("rotates the token hash so the previous link stops working", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.findFirst.mockResolvedValue(invite());
    db.workspaceInvite.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...invite(), ...data }),
    );

    const sent = await service().resend(owner, "org-1", "inv-1");

    const data = db.workspaceInvite.update.mock.calls[0][0].data;
    expect(data.tokenHash).toEqual(expect.any(String));
    expect(data.tokenHash).not.toBe("hash");
    expect(sent.url).toContain("/dashboard/invite/");
    expect(mail.send).toHaveBeenCalled();
  });

  it("refuses a link that is no longer live", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.findFirst.mockResolvedValue(invite({ revokedAt: new Date() }));

    await expect(service().resend(owner, "org-1", "inv-1")).rejects.toBeInstanceOf(GoneException);
  });
});

describe("InviteService.revoke", () => {
  it("kills the link immediately", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.findFirst.mockResolvedValue(invite());
    db.workspaceInvite.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...invite(), ...data }),
    );

    await service().revoke(owner, "org-1", "inv-1");

    expect(db.workspaceInvite.update).toHaveBeenCalledWith({
      where: { id: "inv-1" },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

describe("InviteService.create", () => {
  it("refuses an address that is already a member", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.user.findUnique.mockResolvedValue({ id: "user-sam", memberships: [{ id: "mem-1" }] });

    await expect(
      service().create(owner, "org-1", "sam@nightshift.example", "door"),
    ).rejects.toMatchObject({ response: { code: "ALREADY_MEMBER" } });
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
  });

  it("refuses a second live invite for the same address", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.findFirst.mockResolvedValueOnce({ id: "inv-live" });

    await expect(
      service().create(owner, "org-1", "sam@nightshift.example", "door"),
    ).rejects.toMatchObject({ response: { code: "INVITE_PENDING" } });
    expect(db.workspaceInvite.create).not.toHaveBeenCalled();
  });

  it("stores only a hash and returns the link once", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve(invite(data)),
    );

    const created = await service().create(owner, "org-1", "Sam@Nightshift.Example", "door");

    const data = db.workspaceInvite.create.mock.calls[0][0].data;
    expect(data.email).toBe("sam@nightshift.example");
    expect(data.tokenHash).toHaveLength(64);
    expect(created.url).toContain("/dashboard/invite/");
    expect(created.emailSent).toBe(true);
  });

  it("still returns a usable link when mail fails", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "promoter" });
    db.workspaceInvite.create.mockResolvedValue(invite());
    mail.send.mockResolvedValue(false);

    const created = await service().create(owner, "org-1", "sam@nightshift.example", "door");

    expect(created.emailSent).toBe(false);
    expect(created.url).toContain("/dashboard/invite/");
  });

  it("refuses a member who does not run the workspace", async () => {
    db.membership.findUnique.mockResolvedValue({ role: "door" });

    await expect(
      service().create(user({ role: "door" }), "org-1", "sam@nightshift.example", "door"),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
