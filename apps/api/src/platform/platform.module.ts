import { Module } from "@nestjs/common";
import { PlatformController } from "./platform.controller";
import { PlatformService } from "./platform.service";
import { InviteService } from "./invite.service";
import { InviteController, OrganisationInviteController } from "./invite.controller";

@Module({
  controllers: [PlatformController, InviteController, OrganisationInviteController],
  providers: [PlatformService, InviteService],
  exports: [PlatformService],
})
export class PlatformModule {}
