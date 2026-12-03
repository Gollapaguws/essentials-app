import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ArtistsModule } from "../artists/artists.module";
import { PlatformModule } from "../platform/platform.module";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

@Module({
  imports: [AuthModule, ArtistsModule, PlatformModule],
  controllers: [UsersController],
  providers: [UsersService],
  // Partner approvals provision a login into the new workspace.
  exports: [UsersService],
})
export class UsersModule {}
