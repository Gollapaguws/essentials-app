import { escapeHtml } from "./html";

/** The payout block a payer needs on the emailed invoice. */
export interface InvoiceEmailBank {
  bankAccountHolder: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankBranchCode: string | null;
  bankAccountType: string | null;
}

export interface InvoiceEmailInput {
  /** DJ invoice or door invoice, only used for the label in the copy. */
  kind: "artist" | "door";
  number: string;
  status: string;
  fromName: string;
  venueName: string | null;
  eventTitle: string | null;
  eventDate: Date | null;
  items: Array<{ label: string; amount: number }>;
  total: number;
  bank: InvoiceEmailBank | null;
}

const money = (value: number) => `R${value.toLocaleString()}`;

const date = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

/**
 * The invoice as an email: a short plain-text version for clients that strip
 * HTML, and an inline-styled table for the ones that do not. Print still uses
 * the branded pages, so this stays deliberately simple.
 */
export function renderInvoiceEmail(input: InvoiceEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const label = input.kind === "artist" ? "DJ invoice" : "Door invoice";
  const event = [input.eventTitle, input.venueName].filter(Boolean).join(" at ");
  const when = date(input.eventDate);
  const subject = `${label} ${input.number} — ${input.eventTitle ?? input.venueName ?? "SONUS"}`;

  const bankRows = (
    [
      ["Account holder", input.bank?.bankAccountHolder],
      ["Bank", input.bank?.bankName],
      ["Account number", input.bank?.bankAccountNumber],
      ["Branch code", input.bank?.bankBranchCode],
      ["Account type", input.bank?.bankAccountType],
    ] as const
  ).filter(([, value]) => value?.trim());

  const text = [
    `${label} ${input.number} (${input.status})`,
    `From: ${input.fromName}`,
    `Pay to: ${input.venueName ?? "the venue"}`,
    event ? `Night: ${event}${when ? ` on ${when}` : ""}` : "",
    "",
    "Items:",
    ...input.items.map((item) => `- ${item.label} — ${money(item.amount)}`),
    "",
    `Total: ${money(input.total)}`,
    ...(bankRows.length
      ? [
          "",
          "Payment details:",
          ...bankRows.map(([name, value]) => `${name}: ${value}`),
          `Please quote ${input.number} as the reference.`,
        ]
      : []),
    "",
    "Sent from SONUS.",
  ].join("\n");

  const itemRows = input.items
    .map(
      (item) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e5e5e5;font-size:14px;color:#0a0a0a">${escapeHtml(
          item.label,
        )}</td><td style="padding:8px 0;border-bottom:1px solid #e5e5e5;font-size:14px;color:#0a0a0a;text-align:right;white-space:nowrap">${money(
          item.amount,
        )}</td></tr>`,
    )
    .join("");

  const bank = bankRows.length
    ? `<div style="margin-top:24px;padding:16px;border:1px solid #e5e5e5;background:#fafafa">
        <p style="margin:0 0 8px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#555">Payment details</p>
        ${bankRows
          .map(
            ([name, value]) =>
              `<p style="margin:4px 0;font-size:14px;color:#0a0a0a"><strong>${escapeHtml(name)}:</strong> ${escapeHtml(
                value,
              )}</p>`,
          )
          .join("")}
        <p style="margin:10px 0 0;font-size:12px;color:#666">Please quote ${escapeHtml(
          input.number,
        )} as the reference.</p>
      </div>`
    : "";

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f4f2;font-family:Helvetica,Arial,sans-serif">
    <div style="max-width:600px;margin:0 auto;padding:32px;background:#ffffff">
      <p style="margin:0 0 4px;font-size:12px;letter-spacing:4px;color:#00b24a">SONUS</p>
      <h1 style="margin:0 0 4px;font-size:22px;color:#0a0a0a">${escapeHtml(label)} ${escapeHtml(
        input.number,
      )}</h1>
      <p style="margin:0 0 20px;font-size:13px;color:#666">${escapeHtml(input.status)}</p>
      <p style="margin:0 0 4px;font-size:14px;color:#0a0a0a"><strong>From:</strong> ${escapeHtml(
        input.fromName,
      )}</p>
      <p style="margin:0 0 4px;font-size:14px;color:#0a0a0a"><strong>Pay to:</strong> ${escapeHtml(
        input.venueName ?? "the venue",
      )}</p>
      ${
        event
          ? `<p style="margin:0 0 4px;font-size:14px;color:#0a0a0a"><strong>Night:</strong> ${escapeHtml(event)}${
              when ? ` on ${when}` : ""
            }</p>`
          : ""
      }
      <table style="width:100%;border-collapse:collapse;margin-top:24px">
        <tr><th style="padding:8px 0;border-bottom:2px solid #00ff66;text-align:left;font-size:11px;letter-spacing:1px;color:#666">ITEM</th><th style="padding:8px 0;border-bottom:2px solid #00ff66;text-align:right;font-size:11px;letter-spacing:1px;color:#666">AMOUNT</th></tr>
        ${itemRows}
        <tr><td style="padding:12px 0;font-size:16px;font-weight:bold;color:#0a0a0a">Total</td><td style="padding:12px 0;font-size:16px;font-weight:bold;color:#0a0a0a;text-align:right;white-space:nowrap">${money(
          input.total,
        )}</td></tr>
      </table>
      ${bank}
      <p style="margin:28px 0 0;font-size:12px;color:#888">Sent from SONUS on behalf of ${escapeHtml(
        input.fromName,
      )}.</p>
    </div>
  </body>
</html>`;

  return { subject, text, html };
}
