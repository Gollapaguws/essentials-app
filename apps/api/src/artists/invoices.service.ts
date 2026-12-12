import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Response } from "express";
import { ConfigService } from "@nestjs/config";
import { prisma, InvoiceStatus, PaymentStatus } from "@essentials/db";
import type { JwtUser } from "../common/roles.guard";
import { NotificationsService } from "../notifications/notifications.service";
import { AccountMailService } from "../account-mail/account-mail.service";
import { randomBytes } from "crypto";
import { escapeHtml } from "../common/html";
import { renderInvoiceEmail } from "../common/invoice-email";
import { canManageInvoice, doorInvoiceScope, invoiceScope } from "../common/org-scope";

/** The fields a venue needs to pay the DJ directly. Account type is optional. */
const REQUIRED_BANK_FIELDS = [
  { label: "account holder", key: "bankAccountHolder" },
  { label: "bank name", key: "bankName" },
  { label: "account number", key: "bankAccountNumber" },
  { label: "branch code", key: "bankBranchCode" },
] as const;

type BankProfile = {
  bankAccountHolder: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankBranchCode: string | null;
  bankAccountType: string | null;
};

function missingBankFields(profile: BankProfile) {
  return REQUIRED_BANK_FIELDS.filter(({ key }) => !profile[key]?.trim()).map(({ label }) => label);
}

/** The payout block on the printable invoice. Empty for invoices created before this existed. */
function bankDetailsHtml(profile: BankProfile) {
  const rows = [
    ["Account holder", profile.bankAccountHolder],
    ["Bank", profile.bankName],
    ["Account number", profile.bankAccountNumber],
    ["Branch code", profile.bankBranchCode],
    ["Account type", profile.bankAccountType],
  ].filter(([, value]) => value?.trim());
  if (!rows.length) return "";

  return `<div class="bank"><h2>Payment details</h2>${rows
    .map(([label, value]) => `<p><strong>${label}:</strong> ${escapeHtml(value ?? "")}</p>`)
    .join("")}<p class="muted">Please quote the invoice number as your payment reference.</p></div>`;
}

/** One invoice as the promoter statement lists it. */
export interface ReceivedInvoiceRow {
  id: string;
  kind: "artist" | "door";
  eventId: string | null;
  number: string;
  status: string;
  total: number;
  from: string;
  fromEmail: string;
  /** The promoter running the night: the default recipient for invoices and statements. */
  promoterEmail: string | null;
  payerEmail: string | null;
  venue: string | null;
  eventTitle: string | null;
  eventDate: string | null;
  sortAt: string | null;
  items: Array<{ label: string; amount: number }>;
}

const money = (value: number) => `R${value.toLocaleString()}`;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

/** A cell that survives commas, quotes and newlines in an event title. */
function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Phase 3 invoices + payments.
 * - Invoice built from confirmed bookings: performance fee + billable travel legs.
 * - Branded print-ready HTML (print-to-PDF; Puppeteer render script in scripts/).
 * - Payments via PayFast/Stripe payment links (no SDK keys needed in Phase 3).
 */
@Injectable()
export class InvoicesService {
  constructor(
    private config: ConfigService,
    private notifications: NotificationsService,
    private mail: AccountMailService,
  ) {}

  async list(user: JwtUser) {
    const profile = await prisma.artistProfile.findUnique({ where: { userId: user.sub } });
    if (!profile) return [];
    return prisma.invoice.findMany({
      where: { artistId: profile.id },
      include: { items: true, payments: true },
      orderBy: { id: "desc" },
    });
  }

  /**
   * Invoice the venue for a gig the promoter has confirmed as played.
   *
   * One completed booking per invoice, at the stipulated fee (the event's hourly
   * DJ rate × the slot's length). Travel is still estimated elsewhere from the
   * DJ's home base, but it is not billed on invoices. A booking can only ever be
   * billed once — the unique `bookingId` is what enforces that, not the UI.
   */
  async generate(user: JwtUser, bookingIds?: string[]) {
    const profile = await prisma.artistProfile.findUnique({ where: { userId: user.sub } });
    if (!profile) throw new BadRequestException("Create your artist profile first");
    const missing = missingBankFields(profile);
    if (missing.length) {
      throw new BadRequestException(
        `Add your bank account details in My Profile before invoicing (${missing.join(", ")} missing).`,
      );
    }
    if (bookingIds && bookingIds.length > 1) {
      throw new BadRequestException("Invoice one completed gig at a time — each venue pays for its own night");
    }

    const bookings = await prisma.artistBooking.findMany({
      where: {
        artistId: profile.id,
        // Only a gig the promoter confirmed was played may be billed.
        status: "completed",
        invoice: { is: null },
        ...(bookingIds?.length ? { id: { in: bookingIds } } : {}),
      },
      include: {
        event: {
          include: { venue: { select: { name: true, address: true, lat: true, lng: true } } },
        },
      },
      orderBy: { startAt: "desc" },
      ...(bookingIds?.length ? {} : { take: 1 }),
    });
    if (!bookings.length) {
      throw new BadRequestException(
        "No completed, uninvoiced gigs — the promoter confirms a gig was played before you can invoice it",
      );
    }

    const booking = bookings[0];
    if (booking.performanceFee <= 0) {
      throw new BadRequestException(
        "This gig is unpaid (the DJ fee per hour is R0), so there is nothing to invoice",
      );
    }

    const venueName = booking.event.venue.name;
    const hours = Math.max(0.25, (booking.endAt.getTime() - booking.startAt.getTime()) / 3_600_000);
    const number = `ESS-${new Date().getFullYear()}-${randomBytes(3).toString("hex").toUpperCase()}`;
    const items = [
      {
        label: `${booking.event.title} @ ${venueName} — ${+hours.toFixed(2)}h performance (${booking.startAt.toISOString().slice(0, 10)})`,
        amount: booking.performanceFee,
      },
    ];

    return prisma.invoice.create({
      data: {
        artistId: profile.id,
        bookingId: booking.id,
        venueId: booking.event.venueId,
        orgId: booking.event.orgId,
        number,
        status: InvoiceStatus.sent,
        total: booking.performanceFee,
        items: { create: items },
      },
      include: { items: true, venue: { select: { name: true } }, booking: { select: { id: true } } },
    });
  }

  /**
   * Every invoice sent for a promoter's nights, DJ and door alike. This is what
   * the promoter console's Invoices statement is built from; admins see the
   * whole platform.
   */
  async received(user: JwtUser): Promise<ReceivedInvoiceRow[]> {
    const [dj, door] = await Promise.all([
      prisma.invoice.findMany({
        where: invoiceScope(user),
        include: {
          items: { select: { label: true, amount: true } },
          artist: { select: { stageName: true, user: { select: { email: true } } } },
          venue: { select: { name: true, manager: { select: { email: true } } } },
          booking: {
            select: {
              startAt: true,
              event: {
                select: {
                  id: true,
                  title: true,
                  date: true,
                  promoter: { select: { email: true, role: true } },
                },
              },
            },
          },
        },
        orderBy: { id: "desc" },
      }),
      prisma.doorInvoice.findMany({
        where: doorInvoiceScope(user),
        include: {
          items: { select: { label: true, amount: true } },
          profile: { select: { user: { select: { name: true, email: true } } } },
          venue: { select: { name: true, manager: { select: { email: true } } } },
          booking: {
            select: {
              event: {
                select: {
                  id: true,
                  title: true,
                  date: true,
                  promoter: { select: { email: true, role: true } },
                },
              },
            },
          },
        },
        orderBy: { id: "desc" },
      }),
    ]);

    // Nights an admin created carry the admin as promoter, so the workspace's own
    // promoter is the address the invoices and statements belong to.
    const orgIds = [...new Set([...dj, ...door].map((row) => row.orgId).filter((id): id is string => Boolean(id)))];
    const workspacePromoters = await this.workspacePromoters(orgIds);

    const rows = [
      ...dj.map((invoice) => ({
        id: invoice.id,
        kind: "artist" as const,
        eventId: invoice.booking?.event.id ?? null,
        number: invoice.number,
        status: invoice.status,
        total: invoice.total,
        from: invoice.artist.stageName,
        fromEmail: invoice.artist.user.email,
        promoterEmail: this.defaultPromoter(invoice.booking?.event.promoter, invoice.orgId, workspacePromoters),
        payerEmail: invoice.venue?.manager?.email ?? null,
        venue: invoice.venue?.name ?? null,
        eventTitle: invoice.booking?.event.title ?? null,
        eventDate: invoice.booking?.event.date.toISOString() ?? null,
        sortAt: (invoice.booking?.startAt ?? invoice.booking?.event.date)?.toISOString() ?? null,
        items: invoice.items,
      })),
      ...door.map((invoice) => ({
        id: invoice.id,
        kind: "door" as const,
        eventId: invoice.booking.event.id,
        number: invoice.number,
        status: invoice.status,
        total: invoice.total,
        from: invoice.profile.user.name ?? invoice.profile.user.email,
        fromEmail: invoice.profile.user.email,
        promoterEmail: this.defaultPromoter(invoice.booking.event.promoter, invoice.orgId, workspacePromoters),
        payerEmail: invoice.venue?.manager?.email ?? null,
        venue: invoice.venue?.name ?? null,
        eventTitle: invoice.booking.event.title,
        eventDate: invoice.booking.event.date.toISOString(),
        sortAt: invoice.booking.event.date.toISOString(),
        items: invoice.items,
      })),
    ];

    // One statement in date order, newest night first; the two invoice tables
    // share no ids, so the kind is part of the identity the page uses.
    return rows.sort((a, b) => (b.sortAt ?? "").localeCompare(a.sortAt ?? ""));
  }

  /** First promoter member per workspace, oldest membership first. */
  private async workspacePromoters(orgIds: string[]) {
    const byOrg = new Map<string, string>();
    if (!orgIds.length) return byOrg;
    const members = await prisma.membership.findMany({
      where: { orgId: { in: orgIds }, role: "promoter" },
      select: { orgId: true, user: { select: { email: true } } },
      orderBy: { createdAt: "asc" },
    });
    for (const member of members) {
      if (member.user.email && !byOrg.has(member.orgId)) byOrg.set(member.orgId, member.user.email);
    }
    return byOrg;
  }

  /**
   * The promoter a night's money belongs to. An admin who creates a night is
   * recorded as its promoter, so fall back to the workspace's promoter member
   * rather than sending that workspace's invoices to the admin.
   */
  private defaultPromoter(
    eventPromoter: { email: string; role: string } | null | undefined,
    orgId: string | null,
    workspacePromoters: Map<string, string>,
  ) {
    if (eventPromoter?.role === "promoter" && eventPromoter.email) return eventPromoter.email;
    return (orgId ? workspacePromoters.get(orgId) : undefined) ?? eventPromoter?.email ?? null;
  }

  /**
   * The statement for one event, or every night when no event is named. A
   * statement belongs to a night: its header, lines and totals are that event's
   * alone, never a running total across the promoter's calendar.
   */
  private forStatement(rows: ReceivedInvoiceRow[], eventId?: string) {
    if (!eventId) return rows;
    const filtered = rows.filter((row) => row.eventId === eventId);
    if (!filtered.length) throw new NotFoundException("No invoices for that event");
    return filtered;
  }

  /** One event's statement as a branded, print-to-PDF page. */
  async renderStatement(user: JwtUser, eventId?: string) {
    const rows = this.forStatement(await this.received(user), eventId);
    return this.statementHtml(rows, user.email, false, eventId);
  }

  /** One event's statement as a CSV: one row per invoice line. */
  async statementCsv(user: JwtUser, res: Response, eventId?: string) {
    const rows = this.forStatement(await this.received(user), eventId);
    const lines = [
      [
        "date",
        "invoice",
        "type",
        "from",
        "from_email",
        "event",
        "venue",
        "status",
        "item",
        "amount",
        "invoice_total",
      ].join(","),
      ...rows.flatMap((row) => {
        const base = [
          day(row.eventDate),
          row.number,
          row.kind === "artist" ? "DJ" : "Door",
          row.from,
          row.fromEmail,
          row.eventTitle ?? "",
          row.venue ?? "",
          row.status,
        ];
        const items = row.items.length ? row.items : [{ label: "", amount: row.total }];
        return items.map((item) =>
          [...base, item.label, item.amount, row.total].map(csvCell).join(","),
        );
      }),
    ];
    const slug = (rows[0]?.eventTitle ?? "night")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="statement-${slug || "night"}-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.send(lines.join("\n"));
  }

  /** Email one event's statement (defaults to the promoter's own address). */
  async emailStatement(user: JwtUser, to?: string, eventId?: string) {
    const rows = this.forStatement(await this.received(user), eventId);
    // A statement is the promoter's, so it goes to the promoter unless another address is typed.
    const owner = (eventId ? rows[0]?.promoterEmail : null) || user.email;
    const recipient = to?.trim() || owner;
    if (!recipient) throw new BadRequestException("Enter the address to send the statement to.");
    const invoiced = rows.reduce((sum, row) => sum + row.total, 0);
    const paid = rows
      .filter((row) => row.status === "paid")
      .reduce((sum, row) => sum + row.total, 0);
    const night = eventId ? rows[0] : undefined;
    const subject = night
      ? `Invoice statement — ${night.eventTitle ?? "Night"} (${day(
          night.eventDate,
        )}) — ${rows.length} invoice${rows.length === 1 ? "" : "s"} — ${money(invoiced)}`
      : `Invoice statement — ${rows.length} invoice${rows.length === 1 ? "" : "s"} — ${money(invoiced)}`;
    const sent = await this.mail.sendMessage({
      to: recipient,
      subject,
      text: this.statementText(rows, owner, eventId),
      html: this.statementHtml(rows, owner, true, eventId),
    });
    if (!sent) {
      throw new ServiceUnavailableException(
        "The statement email could not be sent — check the mail settings and try again.",
      );
    }
    return { sent: true, to: recipient, invoices: rows.length, invoiced, paid };
  }

  private statementText(rows: ReceivedInvoiceRow[], email: string, eventId?: string) {
    const invoiced = rows.reduce((sum, row) => sum + row.total, 0);
    const paid = rows
      .filter((row) => row.status === "paid")
      .reduce((sum, row) => sum + row.total, 0);
    const night = eventId ? rows[0] : undefined;
    return [
      night
        ? `Statement of invoices — ${night.eventTitle ?? "Night"} — ${day(
            night.eventDate,
          )}${night.venue ? ` — ${night.venue}` : ""} — ${email} — ${new Date()
            .toISOString()
            .slice(0, 10)}`
        : `Statement of invoices — ${email} — ${new Date().toISOString().slice(0, 10)}`,
      `Invoiced ${money(invoiced)} · Paid ${money(paid)} · Outstanding ${money(invoiced - paid)}`,
      "",
      ...rows.flatMap((row) => [
        `${day(row.eventDate)} · ${row.number} (${row.kind === "artist" ? "DJ" : "Door"}) · ${row.from} · ${
          row.eventTitle ?? "Night"
        }${row.venue ? ` at ${row.venue}` : ""} · ${row.status} · ${money(row.total)}`,
        ...row.items.map((item) => `    - ${item.label} — ${money(item.amount)}`),
      ]),
      "",
      rows.length ? `Statement total ${money(invoiced)}` : "No invoices yet.",
    ].join("\n");
  }

  /**
   * One statement for print and email alike. Inline styles are deliberate: the
   * same document is opened in a browser to print and dropped into an email,
   * where a stylesheet in the head is often stripped.
   */
  private statementHtml(
    rows: ReceivedInvoiceRow[],
    email: string,
    forEmail = false,
    eventId?: string,
  ) {
    const invoiced = rows.reduce((sum, row) => sum + row.total, 0);
    const paid = rows
      .filter((row) => row.status === "paid")
      .reduce((sum, row) => sum + row.total, 0);
    const outstanding = invoiced - paid;
    const night = eventId ? rows[0] : undefined;
    const prepared = new Date().toISOString().slice(0, 10);
    const context = night
      ? `  <p style="margin:8px 0 0;font-size:15px;font-weight:bold">${escapeHtml(
          night.eventTitle ?? "Night",
        )}</p>
    <p style="margin:2px 0 20px;font-size:12px;color:#666">${escapeHtml(
      day(night.eventDate),
    )}${night.venue ? ` · ${escapeHtml(night.venue)}` : ""} · ${escapeHtml(
      email,
    )} · prepared ${prepared}</p>`
      : `  <p style="margin:6px 0 20px;font-size:12px;color:#666">${escapeHtml(
          email,
        )} · prepared ${prepared}</p>`;

    const groups = rows
      .map(
        (row) => `<tr>
          <td style="padding:10px 6px;border-top:1px solid #ddd;font-size:13px;color:#666;white-space:nowrap;vertical-align:top">${day(
            row.eventDate,
          )}</td>
          <td style="padding:10px 6px;border-top:1px solid #ddd;font-size:13px;vertical-align:top"><strong>${escapeHtml(
            row.number,
          )}</strong><br/><span style="font-size:10px;letter-spacing:1px;color:#888">${
            row.kind === "artist" ? "DJ" : "DOOR"
          }</span></td>
          <td style="padding:10px 6px;border-top:1px solid #ddd;font-size:13px;vertical-align:top">${escapeHtml(
            row.from,
          )}<br/><span style="font-size:11px;color:#888">${escapeHtml(
            row.fromEmail,
          )}</span></td>
          <td style="padding:10px 6px;border-top:1px solid #ddd;font-size:13px;vertical-align:top"><strong>${escapeHtml(
            row.eventTitle ?? "Night",
          )}</strong>${
            row.venue ? ` · ${escapeHtml(row.venue)}` : ""
          }<br/><span style="font-size:11px;color:#888">${escapeHtml(
            row.status,
          )}</span></td>
          <td style="padding:10px 6px;border-top:1px solid #ddd;font-size:13px;text-align:right;white-space:nowrap;vertical-align:top"><strong>${money(
            row.total,
          )}</strong></td>
        </tr>${row.items
          .map(
            (item) => `<tr>
              <td></td><td></td><td></td>
              <td style="padding:2px 6px 2px 22px;font-size:12px;color:#555">${escapeHtml(
                item.label,
              )}</td>
              <td style="padding:2px 6px;font-size:12px;color:#555;text-align:right;white-space:nowrap">${money(
                item.amount,
              )}</td>
            </tr>`,
          )
          .join("")}`,
      )
      .join("");

    return `<!doctype html>
<html><head><title>Invoice statement — ${escapeHtml(email)}</title>
<style>@media print{body{padding:0;background:#fff}.noprint{display:none}}</style>
</head>
<body style="margin:0;padding:24px;background:#f4f4f2;font-family:Helvetica,Arial,sans-serif;color:#0a0a0a">
  <div style="max-width:820px;margin:0 auto;padding:32px;background:#fff">
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:4px;color:#00b24a">SONUS</p>
    <h1 style="margin:0;font-size:22px;letter-spacing:1px">STATEMENT OF INVOICES</h1>
${context}
    <p style="margin:0 0 20px;font-size:13px">Invoiced <strong>${money(
      invoiced,
    )}</strong> · Paid <strong style="color:#00a844">${money(
      paid,
    )}</strong> · Outstanding <strong>${money(outstanding)}</strong></p>
    ${
      forEmail
        ? ""
        : '<p class="noprint" style="margin:0 0 16px;padding:10px 12px;background:#f4f4f2;font-size:12px;color:#555">Print this page (Ctrl+P / Cmd+P) to save the statement as a PDF.</p>'
    }
    <table style="width:100%;border-collapse:collapse">
      <thead><tr>
        <th style="padding:6px;border-bottom:2px solid #00ff66;text-align:left;font-size:10px;letter-spacing:1px;color:#666">DATE</th>
        <th style="padding:6px;border-bottom:2px solid #00ff66;text-align:left;font-size:10px;letter-spacing:1px;color:#666">INVOICE</th>
        <th style="padding:6px;border-bottom:2px solid #00ff66;text-align:left;font-size:10px;letter-spacing:1px;color:#666">FROM</th>
        <th style="padding:6px;border-bottom:2px solid #00ff66;text-align:left;font-size:10px;letter-spacing:1px;color:#666">NIGHT &amp; LINES</th>
        <th style="padding:6px;border-bottom:2px solid #00ff66;text-align:right;font-size:10px;letter-spacing:1px;color:#666">AMOUNT</th>
      </tr></thead>
      <tbody>${groups || `<tr><td colspan="5" style="padding:24px 6px;text-align:center;font-size:13px;color:#888">No invoices yet.</td></tr>`}</tbody>
      <tfoot><tr>
        <td colspan="4" style="padding:12px 6px;border-top:2px solid #0a0a0a;text-align:right;font-size:11px;letter-spacing:1px;color:#666">STATEMENT TOTAL</td>
        <td style="padding:12px 6px;border-top:2px solid #0a0a0a;text-align:right;font-size:16px;font-weight:bold;white-space:nowrap">${money(
          invoiced,
        )}</td>
      </tr></tfoot>
    </table>
    <p style="margin:24px 0 0;font-size:11px;color:#888">Each invoice is paid directly to the DJ or door host using the payment details on its own print page. This statement is a summary, not a tax invoice.</p>
  </div>
</body></html>`;
  }

  /** The promoter records the venue's payment, which clears the invoice everywhere. */
  async markPaid(user: JwtUser, invoiceId: string) {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        orgId: true,
        number: true,
        status: true,
        total: true,
        artist: { select: { userId: true } },
        booking: { select: { event: { select: { title: true, promoterId: true } } } },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (!canManageInvoice(user, invoice)) {
      throw new ForbiddenException("Not your event");
    }
    if (invoice.status === "paid") return { ok: true, status: "paid", idempotent: true };

    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: "paid" } });

    // Best-effort: the payment is recorded even if the bell or Telegram fails.
    try {
      const event = invoice.booking?.event;
      await this.notifications.deliver([invoice.artist.userId], {
        kind: "invoice",
        title: `Invoice paid — ${event?.title ?? invoice.number}`,
        body: `The promoter marked invoice ${invoice.number} (${money(invoice.total)}) as paid${
          event?.title ? ` for ${event.title}` : ""
        }. The money is on its way — see your earnings.`,
        link: `${(this.config.get<string>("APP_URL") ?? "https://sonus.essentialsedm.com").replace(/\/$/, "")}/earnings`,
        channels: ["inapp", "telegram"],
      });
    } catch {
      // Never fail the payment because a notification could not be sent.
    }
    return { ok: true, status: "paid" };
  }

  /** Email one invoice, to the promoter by default or any address the promoter types. */
  async email(user: JwtUser, invoiceId: string, to?: string) {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        items: { select: { label: true, amount: true } },
        artist: {
          select: {
            stageName: true,
            bankAccountHolder: true,
            bankName: true,
            bankAccountNumber: true,
            bankBranchCode: true,
            bankAccountType: true,
            user: { select: { email: true } },
          },
        },
        venue: { select: { name: true, manager: { select: { email: true } } } },
        booking: {
          select: {
            event: {
              select: {
                title: true,
                date: true,
                promoterId: true,
                promoter: { select: { email: true, role: true } },
              },
            },
          },
        },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (!canManageInvoice(user, invoice)) {
      throw new ForbiddenException("Not your event");
    }

    // Defaults to the promoter the night's money belongs to; any other address can be typed.
    const promoterEmail = this.defaultPromoter(
      invoice.booking?.event.promoter,
      invoice.orgId,
      await this.workspacePromoters(invoice.orgId ? [invoice.orgId] : []),
    );
    const recipient = to?.trim() || promoterEmail || invoice.venue?.manager?.email || "";
    if (!recipient) {
      throw new BadRequestException(
        "No promoter email on this night — enter the address to send the invoice to.",
      );
    }

    const rendered = renderInvoiceEmail({
      kind: "artist",
      number: invoice.number,
      status: invoice.status,
      fromName: invoice.artist.stageName,
      venueName: invoice.venue?.name ?? null,
      eventTitle: invoice.booking?.event.title ?? null,
      eventDate: invoice.booking?.event.date ?? null,
      items: invoice.items,
      total: invoice.total,
      bank: invoice.artist,
    });
    const sent = await this.mail.sendMessage({ to: recipient, ...rendered });
    if (!sent) {
      throw new ServiceUnavailableException(
        "The invoice email could not be sent — check the mail settings and try again.",
      );
    }
    return { sent: true, to: recipient };
  }

  /** Branded print-ready invoice (open and Ctrl+P → PDF, or render with scripts/invoice-pdf.mjs). */
  async renderHtml(user: JwtUser, invoiceId: string) {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        items: true,
        artist: { include: { user: { select: { name: true, email: true } } } },
        venue: { select: { name: true, address: true } },
        booking: { select: { event: { select: { promoterId: true } } } },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    const promoterOwns = canManageInvoice(user, invoice);
    if (user.role !== "admin" && invoice.artist.user.email !== user.email && !promoterOwns) {
      throw new ForbiddenException();
    }

    const rows = invoice.items
      .map(
        (i) =>
          `<tr><td>${escapeHtml(i.label)}</td><td style="text-align:right">${i.amount.toLocaleString()}</td></tr>`,
      )
      .join("");
    const bank = bankDetailsHtml(invoice.artist);
    const payment = bank
      ? "using the bank details above or the payment link sent by SONUS"
      : "via the payment link sent by SONUS";
    return `<html><head><title>${escapeHtml(invoice.number)}</title><style>
      body{font-family:Helvetica,Arial,sans-serif;color:#0A0A0A;padding:48px;max-width:640px;margin:auto}
      h1{letter-spacing:3px;color:#00B24A;margin:0}
      .bar{border-top:4px solid #00FF66;margin:12px 0 24px}
      table{width:100%;border-collapse:collapse;margin-top:16px}
      td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left;font-size:14px}
      .total{font-size:18px;font-weight:bold}
      .bank{margin-top:24px;padding:16px;border:1px solid #ddd;background:#fafafa}
      .bank h2{font-size:14px;letter-spacing:1px;margin:0 0 8px}
      .bank p{margin:4px 0;font-size:14px}
      .bank .muted{font-size:12px;color:#666;margin-top:10px}
    </style></head><body>
      <h1>SONUS</h1><div class="bar"></div>
      <p><strong>Invoice ${escapeHtml(invoice.number)}</strong><br/>
      Artist: ${escapeHtml(invoice.artist.stageName)} (${escapeHtml(invoice.artist.user.email)})<br/>
      Gig: ${escapeHtml(invoice.venue?.name ?? "Venue")}${invoice.venue?.address ? `, ${escapeHtml(invoice.venue.address)}` : ""}<br/>
      Date: ${new Date().toISOString().slice(0, 10)} · Status: ${escapeHtml(invoice.status)}</p>
      <table><tr><th>Item</th><th style="text-align:right">Amount</th></tr>${rows}
      <tr><td class="total">Total</td><td class="total" style="text-align:right">${invoice.total.toLocaleString()}</td></tr></table>
      ${bank}
      <p style="font-size:12px;color:#666;margin-top:32px">Payment: ${payment}. Please quote ${escapeHtml(invoice.number)} as the reference. Thank you for playing.</p>
    </body></html>`;
  }

  /**
   * Nudge the venue that a completed gig's invoice is still unpaid. The DJ owns
   * the invoice; the venue's manager is the account that actually pays it.
   */
  async remind(user: JwtUser, invoiceId: string) {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        artist: { select: { stageName: true, user: { select: { email: true } } } },
        venue: { select: { name: true, managerId: true } },
      },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (user.role !== "admin" && invoice.artist.user.email !== user.email) throw new ForbiddenException();
    if (invoice.status === "paid") throw new BadRequestException("That invoice is already paid");
    if (!invoice.venue?.managerId) {
      throw new BadRequestException("The venue on this invoice has no manager account to remind");
    }

    const result = await this.notifications.deliver([invoice.venue.managerId], {
      kind: "invoice",
      title: `Invoice ${invoice.number} is due`,
      body: `${invoice.artist.stageName} is waiting on ${invoice.venue.name} for invoice ${invoice.number} — R${invoice.total.toLocaleString()}.`,
      link: `${(this.config.get<string>("APP_URL") ?? "https://sonus.essentialsedm.com").replace(/\/$/, "")}/venue`,
      channels: ["inapp"],
    });
    return { ...result, invoice: { id: invoice.id, number: invoice.number, total: invoice.total } };
  }

  /** Create a payment link record (PayFast/Stripe hosted link). */
  async createPaymentLink(user: JwtUser, invoiceId: string, provider: "payfast" | "stripe") {
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { artist: { include: { user: true } } },
    });
    if (!invoice) throw new NotFoundException("Invoice not found");
    if (user.role !== "admin" && invoice.artist.user.email !== user.email) throw new ForbiddenException();

    const reference = `${invoice.number}-${randomBytes(4).toString("hex")}`;
    const appUrl = this.config.get("APP_URL") ?? "https://essentials.example";
    const url =
      provider === "stripe"
        ? `${appUrl}/pay/stripe/${reference}` // replace with Stripe Payment Links API once STRIPE_KEY set (Phase 4)
        : `${appUrl}/pay/payfast/${reference}`;
    const payment = await prisma.payment.create({
      data: { invoiceId, provider, reference, amount: invoice.total, status: PaymentStatus.pending },
    });
    return { paymentId: payment.id, provider, reference, url, amount: invoice.total };
  }
}
