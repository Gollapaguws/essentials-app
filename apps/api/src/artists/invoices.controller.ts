import { Controller, Get, Post, Body, Param, Query, Res, UseGuards } from "@nestjs/common";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard";
import type { Response } from "express";
import { IsEmail, IsOptional, IsString } from "class-validator";
import { InvoicesService } from "./invoices.service";
import { Auth, CurrentUser } from "../common/auth.decorator";
import type { JwtUser } from "../common/roles.guard";

class EmailInvoiceDto {
  /** Optional: defaults to the venue manager's address. */
  @IsOptional() @IsEmail() to?: string;
  /** Optional: scopes a statement to one event. */
  @IsOptional() @IsString() eventId?: string;
}

@Controller("invoices")
@UseGuards(SupabaseAuthGuard)
export class InvoicesController {
  constructor(private invoices: InvoicesService) {}

  @Get()
  @Auth("artist", "admin")
  list(@CurrentUser() user: JwtUser) {
    return this.invoices.list(user);
  }

  @Post("generate")
  @Auth("artist", "admin")
  generate(@CurrentUser() user: JwtUser, @Body("bookingIds") bookingIds?: string[]) {
    return this.invoices.generate(user, bookingIds);
  }

  /** Promoter console: every DJ and door invoice for the promoter's nights. */
  @Get("received")
  @Auth("promoter", "admin")
  received(@CurrentUser() user: JwtUser) {
    return this.invoices.received(user);
  }

  /** Promoter console: one event's statement, branded and ready to print. */
  @Get("statement/print")
  @Auth("promoter", "admin")
  async statementPrint(
    @CurrentUser() user: JwtUser,
    @Query("eventId") eventId: string | undefined,
    @Res() res: Response,
  ) {
    const html = await this.invoices.renderStatement(user, eventId);
    res.type("html").send(html);
  }

  /** Promoter console: one event's statement as a CSV, one row per invoice line. */
  @Get("statement.csv")
  @Auth("promoter", "admin")
  statementCsv(
    @CurrentUser() user: JwtUser,
    @Query("eventId") eventId: string | undefined,
    @Res() res: Response,
  ) {
    return this.invoices.statementCsv(user, res, eventId);
  }

  /** Promoter console: email one event's statement, defaulting to the signed-in promoter. */
  @Post("statement/email")
  @Auth("promoter", "admin")
  emailStatement(@CurrentUser() user: JwtUser, @Body() dto: EmailInvoiceDto) {
    return this.invoices.emailStatement(user, dto.to, dto.eventId);
  }

  /** Promoter console: record that the venue has paid this invoice. */
  @Post(":id/paid")
  @Auth("promoter", "admin")
  markPaid(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.invoices.markPaid(user, id);
  }

  /** Promoter console: send the invoice to the venue manager or another address. */
  @Post(":id/email")
  @Auth("promoter", "admin")
  email(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body() dto: EmailInvoiceDto) {
    return this.invoices.email(user, id, dto.to);
  }

  /** Branded HTML invoice — print-to-PDF ready. Promoters can print their own nights. */
  @Get(":id/print")
  @Auth("artist", "promoter", "admin")
  async print(@CurrentUser() user: JwtUser, @Param("id") id: string, @Res() res: Response) {
    const html = await this.invoices.renderHtml(user, id);
    res.type("html").send(html);
  }

  @Post(":id/payment-link")
  @Auth("artist", "admin")
  paymentLink(@CurrentUser() user: JwtUser, @Param("id") id: string, @Body("provider") provider: "payfast" | "stripe") {
    return this.invoices.createPaymentLink(user, id, provider ?? "payfast");
  }

  /** Remind the venue manager that this invoice is still unpaid. */
  @Post(":id/remind")
  @Auth("artist", "admin")
  remind(@CurrentUser() user: JwtUser, @Param("id") id: string) {
    return this.invoices.remind(user, id);
  }
}
