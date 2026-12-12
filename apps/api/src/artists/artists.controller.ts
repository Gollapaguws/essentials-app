import { Controller, Get, Post, Patch, Delete, Body, Param, Query, UseGuards, HttpCode, BadRequestException, Req, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import type { Response } from "express";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import { ArtistsService } from "./artists.service";
import { DjBookingService } from "./dj-booking.service";
import { Auth, CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";
import { MAX_PROFILE_IMAGE_BYTES } from "../common/media-storage";
import { parsePaging } from "../common/paging";
import { IsBoolean, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

class ProfileDto {
  @IsString() stageName!: string;
  /** Free text for the DJ's public profile. Empty string clears it. */
  @IsOptional() @IsString() @MaxLength(2000) bio?: string;
  /** Absolute http(s) URL of the profile image. Empty string clears it. */
  @IsOptional() @IsString() @MaxLength(500) imageUrl?: string;
  @IsOptional() @IsNumber() @Min(1) vehicleConsumptionLPer100km?: number;
  /** Home base for invoice travel. Empty string clears it; coordinates are optional. */
  @IsOptional() @IsString() @MaxLength(240) homeAddress?: string;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) homeLat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) homeLng?: number;
  /** Payout details printed on the DJ's invoices. Empty strings clear a field. */
  @IsOptional() @IsString() @MaxLength(120) bankAccountHolder?: string;
  @IsOptional() @IsString() @MaxLength(120) bankName?: string;
  @IsOptional() @IsString() @MaxLength(34) bankAccountNumber?: string;
  @IsOptional() @IsString() @MaxLength(20) bankBranchCode?: string;
  @IsOptional() @IsString() @MaxLength(40) bankAccountType?: string;
  // travelRatePerKm is deliberately absent: it is the platform standard, set by
  // an admin (PATCH /artists/travel-rate), never by the DJ.
}

export class StandardTravelRateDto {
  // A zero rate would silently zero every DJ's travel pay, so the floor is a cent.
  @IsNumber() @Min(0.01) travelRatePerKm!: number;
}

class ApplyDto {
  /** The event the artist wants to play; the promoter allocates the slot. */
  @IsString() eventId!: string;
}

class NoteDto {
  /** The promoter's private note on a DJ. An empty string clears it. */
  @IsString() @MaxLength(2000) body!: string;
}

class BlackoutDto {
  /** ISO date (or yyyy-mm-dd) of the day the DJ cannot play. */
  @IsString() date!: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

class DecideDto {
  @IsBoolean() confirm!: boolean;
  /** Optional on a decline: the DJ is told why. */
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  /** Confirming allocates this existing (legacy, timed) slot in one action. */
  @IsOptional() @IsString() slotId?: string;
  /** Confirming writes the set's time: "HH:MM" on the event date. */
  @IsOptional() @IsString() startTime?: string;
  @IsOptional() @IsString() endTime?: string;
}

class ExtendSlotDto {
  /** The open slot on the same event to add the DJ to. */
  @IsString() slotId!: string;
}

class MoveSlotDto {
  /** The open slot on the same event to move the booking to. */
  @IsString() slotId!: string;
}

class RecordPastGigDto {
  @IsString() eventId!: string;
  /** The slot the DJ actually played. It must already have ended. */
  @IsString() slotId!: string;
  /** The DJ's artist profile. */
  @IsString() artistId!: string;
  /** Defaults to the slot's fee; set it when the agreed fee differed. */
  @IsOptional() @IsNumber() @Min(0) @Max(1_000_000) performanceFee?: number;
}

@Controller("artists")
@UseGuards(SupabaseAuthGuard)
export class ArtistsController {
  constructor(private artists: ArtistsService, private djBooking: DjBookingService) {}

  @Get("me")
  @Auth("artist", "admin")
  profile(@CurrentUser() user: JwtUser) {
    return this.artists.getProfile(user);
  }

  /** Promoter: the whole DJ roster — profile, travel terms and upcoming gigs. */
  @Get()
  @Auth("promoter", "admin")
  roster(@CurrentUser() user: JwtUser) {
    return this.artists.roster(user);
  }

  @Post("me")
  @Auth("artist", "admin")
  upsertProfile(@CurrentUser() user: JwtUser, @Body() dto: ProfileDto, @Req() req: Request) {
    return this.artists.upsertProfile(user, dto, this.requestOrigin(req));
  }

  /** Admin only: the platform-wide travel rate every DJ's routing and invoices use. */
  @Get("travel-rate")
  @Auth("admin")
  travelRate() {
    return this.artists.standardTravelRate();
  }

  /** Admin only: change the platform-wide travel rate every DJ's routing and invoices use. */
  @Patch("travel-rate")
  @Auth("admin")
  setTravelRate(@Body() dto: StandardTravelRateDto) {
    return this.artists.setStandardTravelRate(dto.travelRatePerKm);
  }

  /** Profile photo upload (jpg/png/webp/avif, max 5 MB). Returns the URL to save via POST /artists/me. */
  @Post("me/image")
  @Auth("artist", "admin")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_PROFILE_IMAGE_BYTES } }))
  uploadProfileImage(@UploadedFile() file: Express.Multer.File | undefined, @Req() req: Request) {
    if (!file) throw new BadRequestException("No file");
    return this.artists.saveProfileImage(file, this.requestOrigin(req));
  }

  @Get("gigs")
  @Auth("artist", "admin")
  gigs(@CurrentUser() user: JwtUser) {
    return this.artists.myGigs(user);
  }

  @Get("route-plan")
  @Auth("artist", "admin")
  plan(@CurrentUser() user: JwtUser, @Query("date") date: string) {
    return this.artists.planDay(user, date);
  }

  @Post("route-plan/save")
  @Auth("artist", "admin")
  savePlan(@CurrentUser() user: JwtUser, @Body("date") date: string) {
    return this.artists.savePlan(user, date);
  }

  /** Gig calendar: open events accepting DJ applications. */
  @Get("gig-calendar")
  @Auth("artist", "admin")
  gigCalendar(@CurrentUser() user: JwtUser) {
    return this.artists.openGigs(user);
  }

  /** Artist: money view — played gigs, what is invoiced, what is still owed. */
  @Get("earnings")
  @Auth("artist", "admin")
  earnings(@CurrentUser() user: JwtUser) {
    return this.artists.earnings(user);
  }

  /** Promoter: every night's DJ spend — committed, invoiced, paid, still out. */
  @Get("settlements")
  @Auth("promoter", "admin")
  settlements(@CurrentUser() user: JwtUser) {
    return this.artists.settlements(user);
  }

  /** Artist: days blocked out, from today onwards. */
  /** DJ: own statement dashboard, grouped by month. */
  @Get("statements")
  @Auth("artist")
  statements(@CurrentUser() user: JwtUser) {
    return this.artists.statements(user);
  }

  /** Promoter: one statement per DJ across their nights, paged by DJ. */
  @Get("statements/djs")
  @Auth("promoter", "admin")
  promoterStatements(
    @CurrentUser() user: JwtUser,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.artists.promoterStatements(user, parsePaging(limit, offset));
  }

  /** Promoter: email a DJ their statement for one month. */
  @Post("statements/email")
  @HttpCode(200)
  @Auth("promoter", "admin")
  emailStatement(
    @CurrentUser() user: JwtUser,
    @Body("artistId") artistId: string,
    @Body("month") month: string | undefined,
  ) {
    return this.artists.emailStatement(user, artistId, month);
  }

  /** One month of DJ money for a DJ, promoter or admin, as a CSV statement. */
  @Get("statements.csv")
  @Auth("artist", "promoter", "admin")
  statement(
    @CurrentUser() user: JwtUser,
    @Query("month") month: string | undefined,
    @Query("artistId") artistId: string | undefined,
    @Res() res: Response,
  ) {
    return this.artists.statementCsv(user, month, res, artistId);
  }

  @Get("blackouts")
  @Auth("artist", "admin")
  blackouts(@CurrentUser() user: JwtUser) {
    return this.artists.blackouts(user);
  }

  /** Artist: block a day so applications on it are refused. */
  @Post("blackouts")
  @Auth("artist", "admin")
  addBlackout(@CurrentUser() user: JwtUser, @Body() dto: BlackoutDto) {
    return this.artists.addBlackout(user, dto.date, dto.reason);
  }

  /** Artist: free a blocked day again. */
  @Delete("blackouts/:id")
  @Auth("artist", "admin")
  removeBlackout(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.artists.removeBlackout(user, id);
  }

  /** Artist: confirmed and played gigs as an .ics file for any calendar app. */
  @Get("gigs.ics")
  @Auth("artist", "admin")
  async gigsIcs(@CurrentUser() user: JwtUser, @Res() res: Response) {
    const ics = await this.artists.gigsIcs(user);
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="essentials-gigs.ics"');
    res.send(ics);
  }

  /** Apply for an event. The promoter allocates the time slot. */
  @Post("gig-calendar/apply")
  @HttpCode(200)
  @Auth("artist", "admin")
  apply(@CurrentUser() user: JwtUser, @Body() dto: ApplyDto) {
    return this.djBooking.apply(user, dto);
  }

  /** Promoter: list DJ applications, optionally for one event. */
  @Get("applications")
  @Auth("promoter", "admin")
  applications(@CurrentUser() user: JwtUser, @Query("eventId") eventId?: string) {
    return this.djBooking.applications(user, eventId);
  }

  /** Promoter: confirm/decline a DJ application. */
  @Post("applications/:id/decide")
  @HttpCode(200)
  @Auth("promoter", "admin")
  decide(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() dto: DecideDto) {
    return this.djBooking.decide(user, id, dto);
  }

  /** Artist: cancel a pending application and remove it from the promoter's queue. */
  @Post("bookings/:id/withdraw")
  @HttpCode(200)
  @Auth("artist")
  withdraw(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.djBooking.withdraw(user, id);
  }

  /** Admin: cancel an active DJ slot, including after a promoter confirmed it. */
  @Post("bookings/:id/cancel")
  @HttpCode(200)
  @Auth("admin")
  cancelBooking(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.djBooking.cancelAsAdmin(user, id);
  }

  /** Promoter: deliberately add a confirmed DJ to one more open slot on the same event. */
  @Post("bookings/:id/extend")
  @HttpCode(200)
  @Auth("promoter", "admin")
  extend(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() dto: ExtendSlotDto) {
    return this.djBooking.extend(user, id, dto.slotId);
  }

  /** Promoter: move an application or confirmed booking to another slot on the same event. */
  @Post("bookings/:id/move")
  @HttpCode(200)
  @Auth("promoter", "admin")
  move(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() dto: MoveSlotDto) {
    return this.djBooking.move(user, id, dto.slotId);
  }

  /**
   * Admin: record a gig that was played but never booked — the correction path
   * for an unregistered or unbooked DJ. Creates a completed, payable booking.
   */
  @Post("bookings/record-past")
  @Auth("admin")
  recordPastGig(@CurrentUser() user: JwtUser, @Body() dto: RecordPastGigDto) {
    return this.djBooking.recordPastGig(user, dto);
  }

  /** Promoter/venue: the gig was played — the second confirmation that unlocks invoicing. */
  @Post("bookings/:id/complete")
  @Auth("promoter", "venue_manager", "admin")
  confirmCompleted(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.djBooking.confirmCompleted(user, id);
  }

  @Post("bookings/:id/status")
  @Auth("artist", "admin")
  bookingStatus(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body("status") status: "pending" | "confirmed" | "cancelled") {
    return this.artists.updateBooking(user, id, { status });
  }

  /**
   * Promoter: their own private note on a DJ.
   *
   * Wrapped in an object on purpose: a bare `null` makes Nest answer with an
   * empty body, which the web client's `res.json()` cannot parse — an unsaved
   * note would surface as a failed request.
   */
  @Get(":id/note")
  @Auth("promoter", "admin")
  async note(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return { note: await this.artists.artistNote(user, id) };
  }

  /** Promoter: save (or clear) their private note on a DJ. Same envelope as GET. */
  @Patch(":id/note")
  @Auth("promoter", "admin")
  async saveNote(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() dto: NoteDto) {
    return { note: await this.artists.saveArtistNote(user, id, dto.body ?? "") };
  }

  /** Promoter: one DJ's full profile and every booking they have had, for judging an application. */
  @Get(":id")
  @Auth("promoter", "admin")
  detail(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.artists.artistDetail(user, id);
  }

  private requestOrigin(req: Request) {
    return `${req.protocol}://${req.get("host")}`;
  }
}
