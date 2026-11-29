import { escapeHtml } from "./html";

/**
 * The paper palette for everything the platform sends out of itself: service
 * email, invoice email and the printable invoice and statement pages.
 *
 * These are HTML strings, so they cannot read the dashboard's CSS variables and
 * have to repeat the values. `npm run check:brand` compares them with
 * scripts/lib/brand-tokens.mjs, so the repetition cannot drift — which it had:
 * service notices were neon-on-black while the console had moved to paper, the
 * invoice email painted `#00ff66` rules on white, and the two print pages
 * carried a third copy each.
 */
export const PAPER = {
  bg: "#f4ede2",
  surface: "#fffdf8",
  line: "#ddd2bd",
  ink: "#191512",
  muted: "#6b6152",
  brass: "#7d5f10",
  ok: "#3f6b2a",
  alert: "#8f2b1f",
} as const;

export type BankProfile = {
  bankAccountHolder: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankBranchCode: string | null;
  bankAccountType: string | null;
};

/** The payout rows the venue needs, in print order. Empty when nothing is set. */
export function bankRows(profile: BankProfile): [string, string][] {
  const rows: [string, string | null][] = [
    ["Account holder", profile.bankAccountHolder],
    ["Bank", profile.bankName],
    ["Account number", profile.bankAccountNumber],
    ["Branch code", profile.bankBranchCode],
    ["Account type", profile.bankAccountType],
  ];
  return rows.filter(([, value]) => value?.trim()).map(([label, value]) => [label, String(value).trim()]);
}

/**
 * A service notice: one column of text on a sheet of paper.
 *
 * Light is forced rather than inherited, because a dark-mode client that
 * inverts paper to near-black and leaves our ink nearly black is unreadable,
 * and there is no media query that fixes it reliably across clients.
 */
export function emailDocument({ paragraphs, footer }: { paragraphs: string[]; footer: string }): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
  </head>
  <body style="margin:0;padding:24px;background:${PAPER.bg};font-family:Helvetica,Arial,sans-serif;color:${PAPER.ink}">
    <div style="max-width:520px;margin:0 auto;padding:24px;background:${PAPER.surface};border:1px solid ${PAPER.line};border-radius:8px">
      <p style="margin:0 0 24px;font-size:12px;letter-spacing:.32em;text-transform:uppercase;color:${PAPER.brass}">ESSENTIALS</p>
      ${paragraphs
        .map((paragraph) => `<p style="margin:0 0 16px;line-height:1.6">${escapeHtml(paragraph)}</p>`)
        .join("\n      ")}
      <p style="margin:24px 0 0;font-size:12px;line-height:1.6;color:${PAPER.muted}">${escapeHtml(footer)}</p>
    </div>
  </body>
</html>`;
}

/**
 * A print-ready invoice. Open it and Ctrl+P → PDF, or render it with
 * `scripts/invoice-pdf.mjs`.
 *
 * One builder for both invoice kinds: the DJ and the door host differ in their
 * labels, not in their paper, and keeping two copies is how they ended up
 * disagreeing. Every ratio here is measured: ink on paper is 15.4:1, muted on
 * paper 5.9:1, brass on paper 5.1:1.
 */
export function invoiceDocument({
  title,
  label,
  meta,
  rows,
  total,
  bank = [],
  reference,
  note,
}: {
  title: string;
  label: string;
  /** Free-form lines under the invoice number: who, where, when, status. */
  meta: string[];
  rows: [string, string][];
  total: string;
  bank?: [string, string][];
  /** The reference the payer should quote; the invoice number, normally. */
  reference?: string;
  note: string;
}): string {
  const bankBlock = bank.length
    ? `<div class="bank"><h2>Payment details</h2>${bank
        .map(([key, value]) => `<p><strong>${escapeHtml(key)}:</strong> ${escapeHtml(value)}</p>`)
        .join("")}<p class="muted">Please quote ${
        reference ? `${escapeHtml(reference)} ` : "the invoice number "
      }as the reference.</p></div>`
    : "";

  return `<html lang="en"><head><meta charset="utf-8" /><title>${escapeHtml(title)}</title><style>
      body{background:${PAPER.bg};color:${PAPER.ink};font-family:Helvetica,Arial,sans-serif;padding:48px;max-width:640px;margin:auto;-webkit-font-smoothing:antialiased}
      h1{font-size:20px;letter-spacing:3px;color:${PAPER.ink};margin:0}
      .bar{border-top:3px solid ${PAPER.brass};margin:12px 0 24px;width:96px}
      .meta p{margin:2px 0;font-size:14px;line-height:1.5}
      table{width:100%;border-collapse:collapse;margin-top:16px}
      td,th{padding:8px;border-bottom:1px solid ${PAPER.line};text-align:left;font-size:14px}
      th{color:${PAPER.muted};font-size:11px;letter-spacing:.14em;text-transform:uppercase}
      tr.total td{border-top:2px solid ${PAPER.ink};border-bottom:none;font-size:18px;font-weight:bold;padding-top:10px}
      .bank{margin-top:24px;padding:16px;border:1px solid ${PAPER.line};background:${PAPER.surface};border-radius:8px}
      .bank h2{font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:${PAPER.brass};margin:0 0 8px}
      .bank p{margin:4px 0;font-size:14px}
      .bank .muted,.note{font-size:12px;color:${PAPER.muted};margin-top:10px}
      .note{margin-top:32px}
      @media print{body{background:#fff;padding:24px}.bank{background:#fff}}
    </style></head><body>
      <h1>SONUS</h1><div class="bar"></div>
      <div class="meta"><p><strong>${escapeHtml(label)}</strong></p>${meta
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join("")}</div>
      <table><tr><th>Item</th><th style="text-align:right">Amount</th></tr>${rows
        .map(([item, amount]) => `<tr><td>${escapeHtml(item)}</td><td style="text-align:right">${escapeHtml(amount)}</td></tr>`)
        .join("")}<tr class="total"><td>Total</td><td style="text-align:right">${escapeHtml(total)}</td></tr></table>
      ${bankBlock}
      <p class="note">${escapeHtml(note)}</p>
    </body></html>`;
}
