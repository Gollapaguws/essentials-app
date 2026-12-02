/**
 * Quote a CSV cell and defuse spreadsheet formulas.
 *
 * Quoting alone is not enough: Excel and LibreOffice evaluate a quoted cell that
 * starts with `=`, `+`, `-`, `@`, a tab or a carriage return as a formula, so a
 * stage name or event title could exfiltrate data (or trigger DDE) when a
 * statement is opened. Prefixing with an apostrophe makes it literal text.
 */
export function csvCell(value: unknown): string {
  const text = String(value ?? "")
    // Embedded newlines break naive parsers even inside quotes.
    .replace(/\r\n?/g, " ")
    .replace(/\n/g, " ");
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
