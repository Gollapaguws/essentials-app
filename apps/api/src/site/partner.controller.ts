import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import { Auth, CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";
import { DecidePartnerApplicationDto, SubmitPartnerApplicationDto } from "./partner.dto";
import { PartnerService } from "./partner.service";

/**
 * "Partner with us" questionnaire and its admin review queue. Submitting is
 * public and throttled like the rest of the site's write surface; everything
 * else is admin-only.
 */
@Controller("site/partner-applications")
export class PartnerController {
  constructor(private readonly partner: PartnerService) {}

  @Post()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  submit(@Body() dto: SubmitPartnerApplicationDto) {
    return this.partner.submit(dto);
  }

  @Get()
  @UseGuards(SupabaseAuthGuard)
  @Auth("admin")
  list(@Query("status") status?: string) {
    return this.partner.list(status);
  }

  @Patch(":id")
  @UseGuards(SupabaseAuthGuard)
  @Auth("admin")
  decide(
    @Param("id") id: string,
    @Body() dto: DecidePartnerApplicationDto,
    @CurrentUser() user: JwtUser,
  ) {
    return this.partner.decide(id, dto.decision, user.email);
  }
}
