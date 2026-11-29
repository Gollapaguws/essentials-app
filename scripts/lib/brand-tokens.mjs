/**
 * One palette, declared once.
 *
 * Before this file the paper tone existed in three places: `--color-bg` in the
 * dashboard, fifty-five `#f5efe0` literals in the public site's stylesheet, and
 * a `theme.ts` in the mobile app. They agreed by luck of two near-identical
 * hexes, not by construction, so the next theme change was guaranteed to update
 * two surfaces and miss the third.
 *
 * This is the canonical source. Each surface maps the roles it actually uses,
 * and `npm run check:brand` fails when a surface has drifted from its mapping —
 * including the printable and emailed documents, whose palette is literal HTML
 * and cannot import anything.
 *
 * A surface may deliberately use a different value for a role (the public site
 * is a noir cinema, so its ground is near-black while the console's is paper).
 * That divergence lives here, named and commented, instead of hiding in a
 * stylesheet.
 */
export const brand = {
  /** The desk the console sits on. */
  paper: "#f4ede2",
  /** A panel: a sheet of slightly brighter paper. */
  paperRaised: "#fffdf8",
  /** Hairline rules and dividers. Decorative; never text. */
  hairline: "#ddd2bd",
  /** Body ink. */
  ink: "#191512",
  /** Secondary ink: ledes, meta, table heads. */
  inkMuted: "#6b6152",
  /** Tertiary ink and chart marks. Darkened from #8b8172, which measured
   *  3.29:1 on paper — under AA for the small tertiary copy that uses it. */
  inkFaint: "#736959",
  /** Brass. Darkened from #8a6a12, which measured 4.36:1 on paper. */
  brass: "#7d5f10",
  alert: "#8f2b1f",
  warn: "#7a5606",
  info: "#1f5f7a",
};

/** `apps/web/src/app/globals.css` — dashboard tokens. */
export const webTheme = {
  bg: brand.paper,
  surface: brand.paperRaised,
  line: brand.hairline,
  neon: brand.brass,
  fg: brand.ink,
  muted: brand.inkMuted,
  faint: brand.inkFaint,
  alert: brand.alert,
  warn: brand.warn,
  info: brand.info,
};

/**
 * `apps/site/src/index.css` — the public site inverts the palette: a midnight
 * screening rather than a paper desk. Same family, different ground, so these
 * are declared rather than derived.
 */
export const sitePalette = {
  "--noir-void": "#0b0b0d",
  "--noir-deep": "#141216",
  "--noir-ice": "#f5efe0",
  "--noir-steel": "#a89f91",
};

/**
 * `apps/mobile/theme.ts` — the door tool is used in the dark, on a phone, at the
 * door. Deliberately unlit.
 */
export const mobileTheme = {
  bg: "#0a0a0a",
  surface: "#141414",
  border: "#222222",
  neon: "#00ff66",
  text: "#ffffff",
  muted: "#888888",
  danger: "#ff3b5c",
};

/** Emailed and printable documents: the same paper and ink as the console. */
export const documentInk = {
  bg: brand.paper,
  surface: brand.paperRaised,
  line: brand.hairline,
  ink: brand.ink,
  muted: brand.inkMuted,
  brass: brand.brass,
  /** Paid / settled marks on a statement. */
  ok: "#3f6b2a",
  alert: brand.alert,
};

/**
 * `apps/mobile/theme.ts` `paper` — the DJ gigs screen. Same paper as the web
 * console, because a DJ swaps between them mid-shift and the two should not
 * disagree about what brass is.
 */
export const mobilePaper = {
  bg: brand.paper,
  surface: brand.paperRaised,
  border: brand.hairline,
  neon: brand.brass,
  text: brand.ink,
  muted: brand.inkMuted,
  faint: brand.inkFaint,
  ok: "#3f6b2a",
  warn: brand.warn,
  alert: brand.alert,
};

/** Hexes that were retired with the light theme and must not come back. */
export const retired = {
  "#0b0b0c": "the old console/email ground",
  "#0a0a0a": "the old console/email ground (mobile may use it; documents may not)",
  "#e9e2d0": "the old console body ink",
  "#c99533": "the old brand gold",
  "#00b24a": "the old neon green",
  "#00ff66": "the old neon green",
  "#8a6a12": "the first brass, 4.36:1 on paper",
  "#8b8172": "the first faint, 3.29:1 on paper",
  "#8d8677": "the first email meta ink, on the old near-black mail",
  "#f4f4f2": "the old invoice-email ground",
};
