import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { ThrottlerModule, ThrottlerGuard } from "@nestjs/throttler";
import { APP_GUARD } from "@nestjs/core";
import { REDIS, RedisModule } from "./common/redis.provider";
import { RedisThrottlerStorage } from "./common/redis-throttler.storage";
import { AuthModule } from "./auth/auth.module";
import { UsersModule } from "./users/users.module";
import { EventsModule } from "./events/events.module";
import { LoyaltyModule } from "./loyalty/loyalty.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { VenuesModule } from "./venues/venues.module";
import { PromotionsModule } from "./promotions/promotions.module";
import { ArtistsModule } from "./artists/artists.module";
import { DoorGigsModule } from "./door-gigs/door-gigs.module";
import { PaymentsModule } from "./payments/payments.module";
import { InsightsModule } from "./insights/insights.module";
import { SiteModule } from "./site/site.module";
import { LiveModule } from "./live/live.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { TelegramModule } from "./telegram/telegram.module";
import { SocialPostingModule } from "./social/social-posting.module";
import { SearchModule } from "./search/search.module";
import { HealthModule } from "./health/health.module";
import { AccountMailModule } from "./account-mail/account-mail.module";
import { UserMailModule } from "./user-mail/user-mail.module";
import { MailModule } from "./mail/mail.module";
import { PlatformModule } from "./platform/platform.module";
import { BillingModule } from "./billing/billing.module";
import { FilesModule } from "./files/files.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ["../../.env", ".env"] }),
    AccountMailModule,
    UserMailModule,
    MailModule,
    ScheduleModule.forRoot(),
    RedisModule,
    HealthModule,
    ThrottlerModule.forRootAsync({
      imports: [RedisModule],
      inject: [REDIS],
      useFactory: (redis: ConstructorParameters<typeof RedisThrottlerStorage>[0]) => ({
        throttlers: [{ ttl: 60_000, limit: 120 }],
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
    AuthModule,
    PlatformModule,
    BillingModule,
    UsersModule,
    EventsModule,
    LoyaltyModule,
    VenuesModule,
    PromotionsModule,
    ArtistsModule,
    DoorGigsModule,
    AnalyticsModule,
    PaymentsModule,
    InsightsModule,
    SiteModule,
    LiveModule,
    TelegramModule,
    NotificationsModule,
    SocialPostingModule,
    SearchModule,
    FilesModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
