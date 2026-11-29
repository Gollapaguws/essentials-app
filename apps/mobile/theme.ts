/** SONUS dark nightlife theme — #0A0A0A / #00FF66, high-energy type. */
export const colors = {
  bg: "#0A0A0A",
  surface: "#141414",
  border: "#222222",
  neon: "#00FF66",
  text: "#FFFFFF",
  muted: "#888888",
  danger: "#FF3B5C",
};

/**
 * Light paper theme for the DJ gigs surface. Mirrors the web console tokens in
 * apps/web/src/app/globals.css so a DJ sees the same paper-and-brass palette on
 * both screens. The rest of the app stays on the dark `colors` palette above.
 */
export const paper = {
  bg: "#f4ede2",
  surface: "#fffdf8",
  border: "#ddd2bd",
  neon: "#7d5f10",
  text: "#191512",
  muted: "#6b6152",
  /** Darkened from #8b8172, which measured 3.29:1 on paper. */
  faint: "#736959",
  ok: "#3f6b2a",
  warn: "#7a5606",
  alert: "#8f2b1f",
};

export const type = { display: { fontSize: 34, fontWeight: "900", letterSpacing: 2 } as const, title: { fontSize: 20, fontWeight: "800" } as const, body: { fontSize: 15 } as const };

export const spacing = (n: number) => n * 4;
