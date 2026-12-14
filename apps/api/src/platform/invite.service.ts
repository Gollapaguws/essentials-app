import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes } from "node:crypto";
import { prisma, type Role } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { AccountMailService } from "../account-mail/account-mail.service";
import { INVITE_ROLES } from "./platform.dto";
import { PlatformService } from "./platform.service";

/** How long a link works before the owner has to send a new one. */
const INVITE_DAYS = 7;

export type InviteState = "pending" | "accepted" | "revoked" | "expired";

export interface InviteSummary {
  id: string;
  email: string;
  role: Role;
  state: InviteState;
  invitedBy: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  createdAt: Date;
}

/** One invite as its creator sees it, plus the one-time link. */
export interface CreatedInvite {
  invite: InviteSummary;
  /** Shown once, because mail can be down and support has to pass it on. */
  url: string;
  emailSent: boolean;
}

const inviteDays = (from: Date) => new Date(from.getTime() + INVITE_DAYS * 24 * 60 * 60 * 1000);

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const newToken = () => randomBytes(24).toString("base64url");

const maskEmail = (email: string) => {
  const [local, domain] = email.split("@");
  if (!domain) return "•••";
  const first = local.slice(0, 1);
  return `${first}${"•".repeat(Math.max(3, local.length - 1))}@${domain}`;
};

/** The state of a link, derived from the row rather than stored as a flag. */
export function inviteState(row: {
  acceptedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}, now = new Date()): InviteState {
  if (row.acceptedAt) return "accepted";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt <= now) return "expired";
  return "pending";
}

function unavailable(): GoneException {
  // One answer for unknown, expired, revoked and used links: the page must not
  // let anyone probe which invites exist.
  return new GoneException({
    code: "INVITE_UNAVAILABLE",
    message: "This invite is no longer available. Ask the workspace owner for a new one.",
  });
}

/**
 * Workspace invites (Phase 3, ONB-003).
 *
 * An owner sends one link per person; the invitee signs in with the address the
 * link was sent to and joins. The membership is created on accept, never on
 * create, so an invite that is never opened leaves nothing behind. The raw token
 * exists in the mail and in the create/resend response only.
 */
@Injectable()
export class InviteService {
  private readonly appUrl: string;

  constructor(
    private readonly mail: AccountMailService,
    private readonly platform: PlatformService,
    config: ConfigService,
  ) {
    this.appUrl = (config.get<string>("APP_URL")?.trim() || "https://sonus.essentialsedm.com").replace(
      /\/+$/,
      "",
    );
  }

  /** The invitee's page. It sits outside the dashboard's auth guard on purpose. */
  linkFor(token: string): string {
    return `${this.appUrl}/dashboard/invite/${token}`;
  }

  /**
   * Create a link for one person. Admin, or a promoter-role member of the
   * workspace — the person who runs it (ownership is not a separate flag yet,
   * see docs/org-onboarding-design.md §3.2).
   */
  async create(user: JwtUser, orgId: string, rawEmail: string, role: Role): Promise<CreatedInvite> {
    await this.assertManager(user, orgId);
    const email = rawEmail.trim().toLowerCase();
    if (!(INVITE_ROLES as readonly Role[]).includes(role)) {
      throw new BadRequestException("That role cannot be granted by an invite.");
    }

    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");

    const account = await prisma.user.findUnique({
      where: { email },
      select: { id: true, memberships: { where: { orgId }, select: { id: true } } },
    });
    if (account?.memberships.length) {
      throw new ConflictException({
        code: "ALREADY_MEMBER",
        message: "That person is already in this workspace.",
      });
    }

    await this.assertNoLiveInvite(orgId, email);

    const token = newToken();
    const row = await this.createRow(orgId, email, role, user.sub, token);
    const emailSent = await this.sendMail(
      row.email,
      org.name,
      row.role,
      user,
      token,
      row.expiresAt,
      Boolean(account),
    );

    return { invite: this.view(row), url: this.linkFor(token), emailSent };
  }

  /** Live invites first, then the last 30 that were accepted, revoked or expired. */
  async list(user: JwtUser, orgId: string) {
    await this.assertManager(user, orgId);
    const rows = await prisma.workspaceInvite.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      take: 60,
      include: { inviter: { select: { name: true, email: true } } },
    });
    const views = rows.map((row) => ({
      ...this.view(row),
      invitedByName: row.inviter.name ?? row.inviter.email,
    }));
    return {
      pending: views.filter((row) => row.state === "pending"),
      resolved: views.filter((row) => row.state !== "pending").slice(0, 30),
    };
  }

  /** Rotate the token and extend the expiry. The previous link stops working. */
  async resend(user: JwtUser, orgId: string, inviteId: string): Promise<CreatedInvite> {
    await this.assertManager(user, orgId);
    const row = await prisma.workspaceInvite.findFirst({ where: { id: inviteId, orgId } });
    if (!row) throw new NotFoundException("Invite not found");
    if (inviteState(row) !== "pending") throw unavailable();

    const org = await prisma.organisation.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException("Organisation not found");

    const account = await prisma.user.findUnique({
      where: { email: row.email },
      select: { id: true, memberships: { where: { orgId }, select: { id: true } } },
    });
    if (account?.memberships.length) {
      throw new ConflictException({
        code: "ALREADY_MEMBER",
        message: "That person is already in this workspace.",
      });
    }

    const token = newToken();
    const updated = await prisma.workspaceInvite.update({
      where: { id: inviteId },
      data: { tokenHash: hashToken(token), expiresAt: inviteDays(new Date()), invitedBy: user.sub },
    });
    const emailSent = await this.sendMail(
      updated.email,
      org.name,
      updated.role,
      user,
      token,
      updated.expiresAt,
      Boolean(account),
    );
    return { invite: this.view(updated), url: this.linkFor(token), emailSent };
  }

  /** Kill the link now. The token hashes stay, so the old URL explains itself. */
  async revoke(user: JwtUser, orgId: string, inviteId: string) {
    await this.assertManager(user, orgId);
    const row = await prisma.workspaceInvite.findFirst({ where: { id: inviteId, orgId } });
    if (!row) throw new NotFoundException("Invite not found");
    if (row.acceptedAt) throw new BadRequestException("That invite has already been used.");

    const updated = await prisma.workspaceInvite.update({
      where: { id: inviteId },
      data: { revokedAt: row.revokedAt ?? new Date() },
    });
    return { ok: true as const, invite: this.view(updated) };
  }

  /**
   * What the invite page may show before sign-in: the workspace, the role, the
   * inviter and a masked address. No token, no account existence.
   */
  async preview(token: string) {
    const row = await prisma.workspaceInvite.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        organisation: { select: { name: true, slug: true } },
        inviter: { select: { name: true, email: true } },
      },
    });
    if (!row) throw unavailable();
    const state = inviteState(row);
    if (state !== "pending") throw unavailable();

    const inviter = row.inviter.name ?? row.inviter.email.split("@")[0];
    return {
      id: row.id,
      state,
      organisation: row.organisation,
      role: row.role,
      email: maskEmail(row.email),
      invitedBy: inviter,
      expiresAt: row.expiresAt,
    };
  }

  /**
   * Join the workspace. The signed-in account's email has to match the invited
   * address; the token only proves the link is genuine. Idempotent for the same
   * account, single use across accounts.
   */
  async accept(user: JwtUser, inviteId: string) {
    const row = await prisma.workspaceInvite.findUnique({
      where: { id: inviteId },
      include: { organisation: { select: { id: true, name: true, slug: true, kind: true } } },
    });
    if (!row) throw unavailable();

    const emailMatches = row.email.toLowerCase() === user.email.trim().toLowerCase();
    if (!emailMatches) {
      throw new ForbiddenException({
        code: "INVITE_EMAIL_MISMATCH",
        message: `This invite is for ${maskEmail(row.email)}. Sign in with that address to join.`,
        email: maskEmail(row.email),
      });
    }

    const state = inviteState(row);
    if (state === "accepted" && row.acceptedBy !== user.sub) {
      throw new ConflictException({
        code: "INVITE_ALREADY_USED",
        message: "This invite has already been used by another account.",
      });
    }
    if (state !== "accepted" && state !== "pending") throw unavailable();

    const now = new Date();
    let alreadyMember = false;
    try {
      await prisma.$transaction(async (tx) => {
        // Conditional write: a second tab (or a second account) that wins the
        // race matches no row and falls through to the re-read below.
        if (state === "pending") {
          const claimed = await tx.workspaceInvite.updateMany({
            where: { id: inviteId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
            data: { acceptedAt: now, acceptedBy: user.sub },
          });
          if (claimed.count === 0) throw unavailable();
        }
        const existing = await tx.membership.findUnique({
          where: { orgId_userId: { orgId: row.orgId, userId: user.sub } },
        });
        alreadyMember = Boolean(existing);
        // An existing membership keeps the role it already has: changing it is
        // the members screen's job, not a side effect of opening an old link.
        if (!existing) {
          await tx.membership.create({
            data: { orgId: row.orgId, userId: user.sub, role: row.role },
          });
        }
      });
    } catch (err) {
      if (!(err instanceof GoneException)) throw err;
      const after = await prisma.workspaceInvite.findUnique({ where: { id: inviteId } });
      if (after?.acceptedBy === user.sub) {
        alreadyMember = true;
      } else {
        throw err;
      }
    }

    this.platform.invalidate(user.sub);
    return {
      alreadyMember,
      role: row.role,
      organisation: row.organisation,
      activeOrgId: row.orgId,
    };
  }

  /**
   * Invites waiting on this email. Used by `/platform/context` so a person who
   * signed in first still sees that a workspace is ready for them. No token.
   */
  async pendingFor(email: string) {
    const rows = await prisma.workspaceInvite.findMany({
      where: {
        email: email.trim().toLowerCase(),
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        role: true,
        expiresAt: true,
        organisation: { select: { name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      organisationName: row.organisation.name,
      role: row.role,
      expiresAt: row.expiresAt,
    }));
  }

  /**
   * Admin, or the member who runs the workspace. The path's org must be the one
   * the membership is in — `x-org-id` says what the client is looking at, not
   * what it may change.
   */
  async assertManager(user: JwtUser, orgId: string): Promise<void> {
    if (user.role === "admin") return;
    const membership = await prisma.membership.findUnique({
      where: { orgId_userId: { orgId, userId: user.sub } },
      select: { role: true },
    });
    if (!membership || membership.role !== "promoter") {
      throw new ForbiddenException("Only the workspace owner can manage members.");
    }
  }

  private async assertNoLiveInvite(orgId: string, email: string) {
    const live = await prisma.workspaceInvite.findFirst({
      where: { orgId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (live) {
      throw new ConflictException({
        code: "INVITE_PENDING",
        message: "There is already a live invite for that address. Resend it instead.",
      });
    }
    // A resolved row with this email no longer blocks the partial unique index,
    // but an expired-but-unrevoked row still holds the index slot.
    const stale = await prisma.workspaceInvite.findFirst({
      where: { orgId, email, acceptedAt: null, revokedAt: null },
      select: { id: true },
    });
    if (stale) {
      await prisma.workspaceInvite.update({ where: { id: stale.id }, data: { revokedAt: new Date() } });
    }
  }

  private async createRow(
    orgId: string,
    email: string,
    role: Role,
    invitedBy: string,
    token: string,
  ) {
    try {
      return await prisma.workspaceInvite.create({
        data: {
          orgId,
          email,
          role,
          invitedBy,
          tokenHash: hashToken(token),
          expiresAt: inviteDays(new Date()),
        },
      });
    } catch (err) {
      // A second invite for the same address at the same time loses the partial
      // unique index; that is a conflict the screen can act on, not a 500.
      if (err && typeof err === "object" && (err as { code?: string }).code === "P2002") {
        throw new ConflictException({
          code: "INVITE_PENDING",
          message: "There is already a live invite for that address. Resend it instead.",
        });
      }
      throw err;
    }
  }

  private async sendMail(
    email: string,
    organisation: string,
    role: Role,
    inviter: JwtUser,
    token: string,
    expiresAt: Date,
    hasAccount: boolean,
  ): Promise<boolean> {
    return this.mail.send(email, {
      kind: "workspace-invite",
      organisation,
      inviter: inviter.email,
      role,
      url: this.linkFor(token),
      expiresOn: expiresAt.toISOString().slice(0, 10),
      hasAccount,
    });
  }

  private view(row: {
    id: string;
    email: string;
    role: Role;
    invitedBy: string;
    expiresAt: Date;
    acceptedAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
  }): InviteSummary {
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      state: inviteState(row),
      invitedBy: row.invitedBy,
      expiresAt: row.expiresAt,
      acceptedAt: row.acceptedAt,
      createdAt: row.createdAt,
    };
  }
}
