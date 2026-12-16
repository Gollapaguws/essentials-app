import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import { Auth, CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";
import {
  AddOrganisationMemberDto,
  CreateOrganisationDto,
  UpdateOrganisationMemberDto,
  UpdateVenueManagerDto,
} from "./platform.dto";
import { InviteService } from "./invite.service";
import { PlatformService } from "./platform.service";

/**
 * Promoter workspaces. A signed-in account can read the workspace it is acting
 * in; only an admin can create one or move people between them.
 */
@Controller("platform")
@UseGuards(SupabaseAuthGuard)
export class PlatformController {
  constructor(
    private readonly platform: PlatformService,
    private readonly invites: InviteService,
  ) {}

  /**
   * Active workspace plus every workspace the caller may use, and any invite
   * waiting on their email so the dashboard can offer to join.
   */
  @Get("context")
  async context(@CurrentUser() user: JwtUser, @Headers("x-org-id") orgId?: string) {
    const [context, pendingInvites] = await Promise.all([
      this.platform.context(user.sub, user.role, user.email, orgId?.trim() || undefined),
      this.invites.pendingFor(user.email).catch(() => []),
    ]);
    return { ...context, pendingInvites };
  }

  /** First-run checklist shown on a promoter's dashboard until setup is done. */
  @Get("onboarding")
  @Auth("promoter")
  onboarding(@CurrentUser() user: JwtUser) {
    return this.platform.onboarding(user);
  }

  @Get("organisations")
  @Auth("admin")
  list() {
    return this.platform.listAll();
  }

  @Post("organisations")
  @Auth("admin")
  create(@Body() dto: CreateOrganisationDto) {
    return this.platform.createOrganisation(dto.name);
  }

  /** The workspace's artists, venues, door staff, events and invoices. */
  @Get("organisations/:id")
  @Auth("admin")
  detail(@Param("id") id: string) {
    return this.platform.workspaceDetail(id);
  }

  /** What deleting this workspace would destroy, for the confirm step. */
  @Get("organisations/:id/contents")
  @Auth("admin")
  contents(@Param("id") id: string) {
    return this.platform.workspaceContents(id);
  }

  /** Delete a workspace and everything it owns. `confirm` must be its name. */
  @Delete("organisations/:id")
  @Auth("admin")
  remove(
    @Param("id") id: string,
    @CurrentUser() user: JwtUser,
    @Query("confirm") confirm?: string,
  ) {
    return this.platform.removeOrganisation(id, confirm, user);
  }

  /** Hand one of the workspace's venues to an account. */
  @Patch("organisations/:id/venues/:venueId")
  @Auth("admin")
  setVenueManager(
    @Param("id") id: string,
    @Param("venueId") venueId: string,
    @Body() dto: UpdateVenueManagerDto,
  ) {
    return this.platform.setVenueManager(id, venueId, dto.managerId);
  }

  @Get("organisations/:id/members")
  @Auth("admin")
  members(@Param("id") id: string) {
    return this.platform.members(id);
  }

  @Post("organisations/:id/members")
  @Auth("admin")
  addMember(@Param("id") id: string, @Body() dto: AddOrganisationMemberDto) {
    return this.platform.addMember(id, dto.email, dto.role);
  }

  @Patch("organisations/:id/members/:userId")
  @Auth("admin")
  updateMemberRole(
    @Param("id") id: string,
    @Param("userId") userId: string,
    @Body() dto: UpdateOrganisationMemberDto,
  ) {
    return this.platform.setMemberRole(id, userId, dto.role);
  }

  @Delete("organisations/:id/members/:userId")
  @Auth("admin")
  removeMember(@Param("id") id: string, @Param("userId") userId: string) {
    return this.platform.removeMember(id, userId);
  }
}
