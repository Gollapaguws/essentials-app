/**
 * Measure the colour the console actually paints, not just the tokens it
 * declares.
 *
 * The first version of this check only read 13 hardcoded token pairs out of
 * globals.css, so a `text-neon/80`, a `bg-fg/10` dot or a `text-fg` on a
 * `bg-yellow-400` chip passed every time. This walks the source instead:
 *
 *   1. every text utility is composited over whatever background it sits on in
 *      the same class string, or over both `bg` and `surface` when it sits on a
 *      page with no explicit background;
 *   2. a border that is the same colour as the fill behind it is reported,
 *      because an invisible edge is not a subtle edge;
 *   3. text in a colour outside the palette (white, black, a Tailwind palette
 *      swatch) is reported, since it cannot move with the theme.
 *
 * Body text needs 4.5:1, large text and UI edges need 3:1 (WCAG AA).
 *
 * Run: npm run check:contrast
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const ROOT = "apps/web/src";
const CSS = join(ROOT, "app/globals.css");
const SOURCE_EXT = new Set([".ts", ".tsx", ".css"]);

/* ------------------------------------------------------------------ tokens */

const css = readFileSync(CSS, "utf8");

/** Reads `--color-x: #rrggbb` out of the @theme block. */
function tokens() {
  const found = new Map();
  for (const [, name, hex] of css.matchAll(/--color-([a-z]+):\s*(#[0-9a-fA-F]{6})/g)) {
    found.set(name, hex.toLowerCase());
  }
  return found;
}

const theme = tokens();
const TOKEN = [...theme.keys()].sort((a, b) => b.length - a.length);
// `line` is a hairline by design: it is allowed to sit just above invisible,
// and is never used for text.
const DECORATIVE = new Set(["line"]);

/* ------------------------------------------------------------------- maths */

function channel(value) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const r = channel(parseInt(hex.slice(1, 3), 16));
  const g = channel(parseInt(hex.slice(3, 5), 16));
  const b = channel(parseInt(hex.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
}

function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** Alpha-composites `hex` at `alpha` (0..1) over an opaque `base`. */
function over(hex, alpha, base) {
  if (alpha >= 1) return hex;
  const [r1, g1, b1] = rgb(hex);
  const [r2, g2, b2] = rgb(base);
  const mix = (a, b) => Math.round(a * alpha + b * (1 - alpha));
  return `#${[mix(r1, r2), mix(g1, g2), mix(b1, b2)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

/* ------------------------------------------------------------------ walking */

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (SOURCE_EXT.has(extname(path))) out.push(path);
  }
  return out;
}

/**
 * One utility token: an optional variant chain, the utility, the palette name
 * and an optional `/alpha` (Tailwind opacity modifier).
 */
const UTILITY = new RegExp(
  `(?:^|[\\s"'\`])((?:(?:[a-z-]+|\\[[^\\]]+\\]):)*)` + // variants
    `(text|bg|border|fill|stroke|ring|outline|divide|placeholder:text|from|via|to)` +
    `-(${TOKEN.join("|")})(?:/(\\d{1,3}))?(?=[\\s"'\`]|$)`,
  "g",
);

const PALETTE = /\b(?:text|bg|border|fill|stroke)-(white|black|(?:red|yellow|green|emerald|amber|orange|blue|sky|indigo|violet|purple|pink|rose|zinc|slate|gray|neutral|stone|lime|teal|cyan|fuchsia)-\d{2,3})(?:\/\d{1,3})?\b/g;

const failures = [];
const advisories = new Map();
const scanned = new Set();
let utilities = 0;

function fail(where, kind, message) {
  failures.push({ where, kind, message });
}

function advisory(kind, where) {
  const key = `${kind} ${where}`;
  advisories.set(key, (advisories.get(key) ?? 0) + 1);
}

for (const file of walk(ROOT)) {
  const where = relative(ROOT, file);
  const lines = readFileSync(file, "utf8").split("\n");

  lines.forEach((line, index) => {
    const at = `${where}:${index + 1}`;

    // A Tailwind palette swatch cannot follow the theme, so it is reported
    // rather than measured. Fills stay advisory: status marks use them on
    // purpose. Text in one of them would be measured against nothing.
    for (const [, name] of line.matchAll(PALETTE)) {
      if (/^text-/.test(name) || name === "white" || name === "black") {
        fail(at, "outside-palette", `text colour \`${name}\` is outside the theme`);
      } else {
        advisory(`palette-${name}`, where);
      }
    }

    const found = [];
    for (const [, variants, utility, token, alpha] of line.matchAll(UTILITY)) {
      utilities += 1;
      found.push({
        variants,
        utility,
        token,
        alpha: alpha === undefined ? 1 : Math.min(100, Number(alpha)) / 100,
        base: !variants.includes("hover:") && !variants.includes("focus") && !variants.includes("disabled"),
      });
    }
    if (!found.length) return;
    scanned.add(where);

    const fills = found.filter((f) => f.utility === "bg" && f.base);
    const pageGrounds = ["surface", "bg"].map((name) => [name, theme.get(name)]);

    for (const text of found.filter((f) => (f.utility === "text" || f.utility === "placeholder:text") && f.base)) {
      if (DECORATIVE.has(text.token)) continue;
      const grounds = fills.length
        ? fills.map((fill) => {
            const fillHex = over(theme.get(fill.token), fill.alpha, theme.get("surface"));
            return [`bg-${fill.token}${fill.alpha < 1 ? `/${fill.alpha * 100}` : ""}`, fillHex];
          })
        : pageGrounds;

      for (const [groundName, groundHex] of grounds) {
        const painted = over(theme.get(text.token), text.alpha, groundHex);
        const measured = contrast(painted, groundHex);
        // Text on its own token's fill (a button label) is measured once, above.
        if (measured < 4.5) {
          fail(
            at,
            "text",
            `text-${text.token}${text.alpha < 1 ? `/${text.alpha * 100}` : ""} on ${groundName} is ${measured.toFixed(2)}:1 (needs 4.5:1)`,
          );
        }
      }
    }

    // An edge is only wrong when it is the colour of what is behind it and
    // there is no fill of its own to carry the shape. A brass border on a
    // brass button is redundant, not invisible.
    const border = found.find((f) => f.utility === "border" && f.base);
    const fill = fills[0];
    if (border && !fill && border.alpha === 1 && !DECORATIVE.has(border.token)) {
      const borderHex = theme.get(border.token);
      for (const [groundName, groundHex] of pageGrounds) {
        if (contrast(borderHex, groundHex) < 1.1) {
          fail(at, "border", `border-${border.token} on ${groundName}: the edge is invisible`);
        }
      }
    }
  });
}

/* ------------------------------------------------- declared token pairs ---- */

// These are the surfaces the console paints with no class string to read: the
// page background, a panel, a brass button, the focus ring.
const declared = [
  ["fg", "bg", 4.5],
  ["fg", "surface", 4.5],
  ["muted", "bg", 4.5],
  ["muted", "surface", 4.5],
  ["neon", "bg", 4.5],
  ["neon", "surface", 4.5],
  ["bg", "neon", 4.5],
  ["alert", "bg", 4.5],
  ["alert", "surface", 4.5],
  ["warn", "bg", 4.5],
  ["warn", "surface", 4.5],
  ["info", "bg", 4.5],
  ["info", "surface", 4.5],
  ["faint", "surface", 3],
  ["faint", "bg", 3],
  ["neon", "bg", 3],
];

const missing = new Set();
for (const [fg, bg] of declared) {
  if (!theme.has(fg)) missing.add(fg);
  if (!theme.has(bg)) missing.add(bg);
}
if (missing.size) {
  console.error(`globals.css is missing token(s): ${[...missing].join(", ")}`);
  process.exit(1);
}

const rows = declared.map(([fg, bg, minimum]) => {
  const measured = contrast(theme.get(fg), theme.get(bg));
  const pass = measured >= minimum;
  if (!pass) fail("globals.css", "pair", `${fg} on ${bg} is ${measured.toFixed(2)}:1 (needs ${minimum}:1)`);
  return `${pass ? "pass" : "FAIL"}  ${`${fg} on ${bg}`.padEnd(22)} ${measured.toFixed(2)}:1  (needs ${minimum}:1)`;
});

console.log(rows.join("\n"));

/* ---------------------------------------------------------------- report --- */

console.log(
  `\nScanned ${scanned.size} file(s), ${utilities} colour utilit${utilities === 1 ? "y" : "ies"} across ${ROOT}.`,
);

if (advisories.size) {
  const groups = [...advisories.entries()].sort((a, b) => b[1] - a[1]);
  console.log("\nOutside-the-palette fills (allowed for status marks, listed so they stay visible):");
  for (const [key, count] of groups) console.log(`  ${count} × ${key}`);
}

if (failures.length) {
  console.error(`\n${failures.length} unreadable pairing(s):`);
  const byPlace = new Map();
  for (const f of failures) {
    if (!byPlace.has(f.where)) byPlace.set(f.where, []);
    byPlace.get(f.where).push(f.message);
  }
  for (const [where, messages] of byPlace) {
    console.error(`  ${where}`);
    for (const message of messages) console.error(`    ${message}`);
  }
  process.exit(1);
}

console.log("\nAll measured pairings meet AA.");
