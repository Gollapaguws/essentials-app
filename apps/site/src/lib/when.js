/**
 * Show a night's times on the Cape Town clock, not the visitor's.
 *
 * South African Standard Time is a fixed UTC+2 with no daylight saving, so one
 * offset is enough. Before this the pages formatted with whatever time zone the
 * browser happened to be in, so a Cape Town visitor saw every door time two
 * hours late while the lineup labels next to it stayed on the Cape Town clock.
 */
const CAPE_TOWN = "Africa/Johannesburg";

/** "Sat, 19 Dec" — the day a night falls on in Cape Town. */
export const whenDay = (date) =>
  new Date(date).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: CAPE_TOWN,
  });

/** "19:00" on the Cape Town clock. */
export const whenClock = (date) =>
  new Date(date).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: CAPE_TOWN,
  });

/** "Saturday, 19 December · 19:00". */
export const whenLong = (date) =>
  `${new Date(date).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: CAPE_TOWN,
  })} · ${whenClock(date)}`;
