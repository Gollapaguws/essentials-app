import { describe, expect, it } from "vitest";
import {
  feeContext,
  formatDuration,
  formatRand,
  formatRemaining,
  formatSlotFee,
  minutesBetween,
} from "./money";

describe("formatRand", () => {
  it("prefixes R and rounds to whole rand", () => {
    expect(formatRand(0)).toBe("R0");
    expect(formatRand(999.6)).toBe(`R${(1000).toLocaleString()}`);
    expect(formatRand(-40)).toBe(`R${(-40).toLocaleString()}`);
  });
});

describe("formatSlotFee", () => {
  it("treats a missing or zero fee as unconfirmed, not free", () => {
    expect(formatSlotFee(0)).toBe("Fee to be confirmed");
    expect(formatSlotFee(null)).toBe("Fee to be confirmed");
    expect(formatSlotFee(undefined)).toBe("Fee to be confirmed");
  });

  it("renders a real fee like every other amount", () => {
    expect(formatSlotFee(450)).toBe(formatRand(450));
  });
});

describe("formatRemaining", () => {
  it("separates no ceiling from a spent ceiling", () => {
    expect(formatRemaining(null)).toBe("No ceiling set");
    expect(formatRemaining(0)).toBe(`${formatRand(0)} left`);
  });

  it("reads a negative remainder as over budget", () => {
    expect(formatRemaining(-1200)).toBe(`${formatRand(1200)} over`);
    expect(formatRemaining(800)).toBe(`${formatRand(800)} left`);
  });
});

describe("formatDuration", () => {
  it("omits zero minutes and pads the remainder", () => {
    expect(formatDuration(60)).toBe("1h");
    expect(formatDuration(90)).toBe("1h30");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(0)).toBe("0m");
  });

  it("never renders a negative length", () => {
    expect(formatDuration(-30)).toBe("0m");
  });
});

describe("minutesBetween", () => {
  it("measures a slot across a DST-free UTC day", () => {
    expect(minutesBetween("2026-12-03T20:00:00.000Z", "2026-12-03T21:30:00.000Z")).toBe(90);
  });

  it("is zero for identical timestamps", () => {
    const at = "2026-12-03T20:00:00.000Z";
    expect(minutesBetween(at, at)).toBe(0);
  });
});

describe("feeContext", () => {
  it("derives an hourly rate from the slot fee and length", () => {
    expect(feeContext(450, 90)).toBe(`${formatRand(300)}/h for 1h30`);
    expect(feeContext(675, 60)).toBe(`${formatRand(675)}/h for 1h`);
  });

  it("falls back to the unconfirmed copy when there is no fee", () => {
    expect(feeContext(0, 60)).toBe("Fee to be confirmed");
  });

  it("never divides by a zero length", () => {
    expect(feeContext(450, 0)).toBe(formatRand(450));
  });
});
