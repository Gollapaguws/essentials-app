/**
 * Money formatting for the planning screens.
 *
 * Matches the web dashboard (`R{amount.toLocaleString()}`), which is the number
 * a promoter will compare against, so the two surfaces never disagree by a
 * decimal or a separator.
 */

/** R1 000-style rendering of a whole-rand amount. No decimals, ever. */
export function formatRand(value: number): string {
  return `R${Math.round(value).toLocaleString()}`;
}

/**
 * A slot's advertised fee. `0` is a real state — the promoter has not set a
 * rate — so it reads as unconfirmed rather than as a free gig.
 */
export function formatSlotFee(value: number | null | undefined): string {
  if (!value) return "Fee to be confirmed";
  return formatRand(value);
}

/** 90 → "1h30", 60 → "1h", 45 → "45m". Slot lengths, not clock times. */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h${String(rest).padStart(2, "0")}` : `${hours}h`;
}

/** Slot length between two ISO timestamps, in whole minutes. */
export function minutesBetween(startIso: string, endIso: string): number {
  return Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000);
}

/** "R450/h for 1h30" — the decision aid beside a slot fee. */
export function feeContext(fee: number | null | undefined, minutes: number): string {
  if (!fee) return "Fee to be confirmed";
  const hours = minutes / 60;
  if (!hours) return formatRand(fee);
  return `${formatRand(Math.round(fee / hours))}/h for ${formatDuration(minutes)}`;
}

/** Signed amount, e.g. "R1 200 over" or "R800 left". */
export function formatRemaining(remaining: number | null): string {
  if (remaining == null) return "No ceiling set";
  return remaining < 0 ? `${formatRand(Math.abs(remaining))} over` : `${formatRand(remaining)} left`;
}
