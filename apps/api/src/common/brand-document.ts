import { escapeHtml } from "./html";

/**
 * The paper palette for everything the platform sends out of itself: service
 * email and invoice email.
 *
 * These are HTML strings, so they cannot read the dashboard's CSS variables and
 * have to repeat the values. `npm run check:brand` compares them with
 * scripts/lib/brand-tokens.mjs, so the repetition cannot drift — which it had:
 * this was a neon-on-black notice with `#c99533` headings while the console had
 * moved to paper, and a second invoice builder with `#00ff66` rules on white.
 */
export const PAPER = {
  bg: "#f4ede2",
  surface: "#fffdf8",
  line: "#ddd2bd",
  ink: "#191512",
  muted: "#6b6152",
  brass: "#7d5f10",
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
