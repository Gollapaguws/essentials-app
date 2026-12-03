import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from "class-validator";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import { Auth, CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";
import { BillingService } from "./billing.service";

export class SetQuotaOverrideDto {
  @IsString() @MaxLength(100) orgId!: string;
  /** Namespaced metric, e.g. `social.publishes`. */
  @IsString() @Matches(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/) metric!: string;
  /** The limit that replaces the plan's. 0 blocks the feature. */
  @IsInt() @Min(0) limit!: number;
  @IsOptional() @IsString() @MaxLength(240) note?: string;
}

/**
 * Plans, the active workspace's subscription, and usage counters.
 *
 * Read-only on purpose: Phase 1 has no checkout and no plan changes from the
 * dashboard. An admin can see every workspace; everyone else sees only the one
 * they are acting in.
 */
@Controller("billing")
@UseGuards(SupabaseAuthGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get("plans")
  @Auth("promoter", "venue_manager", "admin")
  plans() {
    return this.billing.plans();
  }

  @Get("me")
  @Auth("promoter", "venue_manager", "admin")
  me(@CurrentUser() user: JwtUser) {
    if (!user.orgId) throw new ForbiddenException("No workspace is attached to this account.");
    return this.billing.summaryFor(user.orgId);
  }

  @Get("overview")
  @Auth("admin")
  overview() {
    return this.billing.overview();
  }

  /** Admin only: give one workspace its own limit for one metric. */
  @Post("overrides")
  @HttpCode(200)
  @Auth("admin")
  setOverride(@CurrentUser() user: JwtUser, @Body() dto: SetQuotaOverrideDto) {
    return this.billing.setQuotaOverride(dto.orgId, dto.metric, dto.limit, dto.note?.trim() || null, user.sub);
  }

  /** Admin only: drop the override and return the workspace to its plan's limit. */
  @Delete("overrides/:orgId/:metric")
  @Auth("admin")
  clearOverride(@Param("orgId") orgId: string, @Param("metric") metric: string) {
    return this.billing.clearQuotaOverride(orgId, metric);
  }
}
