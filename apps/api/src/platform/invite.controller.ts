import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import { CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";
import { CreateInviteDto } from "./platform.dto";
import { InviteService } from "./invite.service";

/**
 * The invite page's own routes. The preview is public — the invitee has no
 * account yet — and accepting is authenticated but open to every role, because
 * a guest becomes the invited role by joining.
 */
@Controller("platform/invites")
export class InviteController {
  constructor(private readonly invites: InviteService) {}

  /** What the page may show before sign-in: workspace, role, masked address. */
  @Get(":token")
  preview(@Param("token") token: string) {
    return this.invites.preview(token);
  }

  /** Join the workspace the invite belongs to. */
  @Post(":id/accept")
  @UseGuards(SupabaseAuthGuard)
  accept(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.invites.accept(user, id);
  }
}

/**
 * Owner-side invite management. Guarded at the class level; the service decides
 * whether the caller runs the workspace in the path.
 */
@Controller("platform/organisations/:id/invites")
@UseGuards(SupabaseAuthGuard)
export class OrganisationInviteController {
  constructor(private readonly invites: InviteService) {}

  @Post()
  create(@CurrentUser() user: JwtUser, @Param("id") orgId: string, @Body() dto: CreateInviteDto) {
    return this.invites.create(user, orgId, dto.email, dto.role);
  }

  @Get()
  list(@CurrentUser() user: JwtUser, @Param("id") orgId: string) {
    return this.invites.list(user, orgId);
  }

  /** Rotate the link and extend it, because mail may not have arrived. */
  @Post(":inviteId/resend")
  resend(
    @CurrentUser() user: JwtUser,
    @Param("id") orgId: string,
    @Param("inviteId") inviteId: string,
  ) {
    return this.invites.resend(user, orgId, inviteId);
  }

  /** Kill the link immediately. */
  @Delete(":inviteId")
  revoke(
    @CurrentUser() user: JwtUser,
    @Param("id") orgId: string,
    @Param("inviteId") inviteId: string,
  ) {
    return this.invites.revoke(user, orgId, inviteId);
  }
}
