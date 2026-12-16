import { ConflictException, ForbiddenException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { prisma } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { AccountMailService } from "../account-mail/account-mail.service";
import { InviteService } from "./invite.service";
import { PlatformService } from "./platform.service";

/**
 * Accepting an invite against a real Postgres, in two workspaces at once.
 *
 * The unit spec mocks Prisma and so can only assert the query we meant to
 * write. This one proves what the database does: the membership lands in the
 * workspace the link names and nowhere else, a link sent to one address cannot
 * be taken by another account, and a promoter of B cannot mint a link into A.
 *
 * Skipped unless TEST_DATABASE_URL names a `*_test` database, so `npm test`
 * never touches an application database.
 */
const testUrl = process.env.TEST_DATABASE_URL ?? "";
const databaseName = testUrl.split("?")[0].split("/").pop() ?? "";
const enabled = testUrl.length > 0 && databaseName.endsWith("_test");
const describeDb = enabled ? describe : describe.skip;

// Its own prefix, because this file and org-isolation.db.spec.ts clean up by
// prefix and may run side by side.
const ORG_A = "inv-org-a";
const ORG_B = "inv-org-b";

const config = { get: () => undefined } as unknown as ConfigService;
const invites = new InviteService(new AccountMailService(config), new PlatformService(), config);

const ownerA: JwtUser = { sub: "inv-owner-a", email: "owner-a@inv.test", role: "promoter", orgId: ORG_A };
const ownerB: JwtUser = { sub: "inv-owner-b", email: "owner-b@inv.test", role: "promoter", orgId: ORG_B };
const joiner: JwtUser = { sub: "inv-joiner", email: "joiner@inv.test", role: "guest", orgId: "" };
const other: JwtUser = { sub: "inv-other", email: "other@inv.test", role: "guest", orgId: "" };

async function cleanup() {
  const mine = { startsWith: "inv-" };
  await prisma.workspaceInvite.deleteMany({ where: { id: mine } });
  await prisma.workspaceInvite.deleteMany({ where: { orgId: mine } });
  await prisma.membership.deleteMany({ where: { id: mine } });
  await prisma.user.deleteMany({ where: { id: mine } });
  await prisma.organisation.deleteMany({ where: { id: mine } });
}

describeDb("Workspace invites (database)", () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.organisation.createMany({
      data: [
        { id: ORG_A, name: "Company A", slug: "inv-company-a" },
        { id: ORG_B, name: "Company B", slug: "inv-company-b" },
      ],
    });
    await prisma.user.createMany({
      data: [
        { id: ownerA.sub, email: ownerA.email, name: "Owner A", role: "promoter" },
        { id: ownerB.sub, email: ownerB.email, name: "Owner B", role: "promoter" },
        { id: joiner.sub, email: joiner.email, name: "Joiner", role: "guest" },
        { id: other.sub, email: other.email, name: "Other", role: "guest" },
      ],
    });
    await prisma.membership.createMany({
      data: [
        { id: "inv-mem-owner-a", orgId: ORG_A, userId: ownerA.sub, role: "promoter" },
        { id: "inv-mem-owner-b", orgId: ORG_B, userId: ownerB.sub, role: "promoter" },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it("puts the new member in the workspace the link names, and only there", async () => {
    const created = await invites.create(ownerA, ORG_A, "joiner@inv.test", "door");

    const accepted = await invites.accept(joiner, created.invite.id);

    expect(accepted).toMatchObject({ alreadyMember: false, role: "door" });
    expect(accepted.organisation.id).toBe(ORG_A);
    // The active workspace follows the invite, not the account's old state.
    expect(accepted.activeOrgId).toBe(ORG_A);

    const rows = await prisma.membership.findMany({ where: { userId: joiner.sub } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orgId: ORG_A, role: "door" });
  });

  it("will not let a second account take a link sent to someone else", async () => {
    const created = await invites.create(ownerB, ORG_B, "joiner@inv.test", "venue_manager");

    await expect(invites.accept(other, created.invite.id)).rejects.toBeInstanceOf(ForbiddenException);

    const rows = await prisma.membership.findMany({ where: { userId: other.sub } });
    expect(rows).toHaveLength(0);
    // The link is still usable by the person it was meant for.
    const row = await prisma.workspaceInvite.findUniqueOrThrow({ where: { id: created.invite.id } });
    expect(row.acceptedAt).toBeNull();
  });

  it("adds the second workspace's membership and reopens it on a second visit", async () => {
    const row = await prisma.workspaceInvite.findFirstOrThrow({
      where: { orgId: ORG_B, email: "joiner@inv.test" },
    });

    const first = await invites.accept(joiner, row.id);
    expect(first).toMatchObject({ alreadyMember: false, role: "venue_manager" });

    const rows = await prisma.membership.findMany({ where: { userId: joiner.sub } });
    expect(rows.map((r) => r.orgId).sort()).toEqual([ORG_A, ORG_B].sort());
    expect(rows.find((r) => r.orgId === ORG_B)?.role).toBe("venue_manager");
    // The first workspace's role is untouched by joining a second one.
    expect(rows.find((r) => r.orgId === ORG_A)?.role).toBe("door");

    const again = await invites.accept(joiner, row.id);
    expect(again).toMatchObject({ alreadyMember: true, role: "venue_manager" });
    expect(await prisma.membership.count({ where: { userId: joiner.sub } })).toBe(2);
  });

  it("keeps an owner of one workspace out of the other's team", async () => {
    await expect(invites.create(ownerB, ORG_A, "new@inv.test", "promoter")).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(invites.list(ownerB, ORG_A)).rejects.toBeInstanceOf(ForbiddenException);

    const rows = await prisma.workspaceInvite.findMany({ where: { orgId: ORG_A, email: "new@inv.test" } });
    expect(rows).toHaveLength(0);
  });

  it("refuses a second live link for the same address in one workspace", async () => {
    const created = await invites.create(ownerA, ORG_A, "second@inv.test", "door");
    await expect(invites.create(ownerA, ORG_A, "SECOND@inv.test", "promoter")).rejects.toBeInstanceOf(
      ConflictException,
    );

    const rows = await prisma.workspaceInvite.findMany({
      where: { id: created.invite.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe("door");
  });
});
