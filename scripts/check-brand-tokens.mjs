#!/usr/bin/env node
/**
 * Fail when a surface has drifted from the palette in scripts/lib/brand-tokens.mjs.
 *
 * Five places paint brand colour and only one of them can import the source:
 * the dashboard's Tailwind theme, the public site's stylesheet, the mobile
 * theme, and the two HTML builders the API sends out (service notices and
 * invoice email). This reads all of them and compares the values they actually
 * contain against the declared mapping, so a theme change that misses a surface
 * fails here instead of ship.
 *
 * Run: npm run check:brand
 */
import { readFileSync } from "node:fs";
import {
  brand,
  documentInk,
  mobilePaper,
  mobileTheme,
  retired,
  sitePalette,
  webTheme,
} from "./lib/brand-tokens.mjs";

const problems = [];
const notes = [];

function hexes(text) {
  return [...text.matchAll(/#[0-9a-fA-F]{6}/g)].map(([hex]) => hex.toLowerCase());
}

/** Retired colours may still be named in a comment explaining the change; only
 *  painted values count. */
function withoutComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n]*/g, "$1");
}

/* ------------------------------------------------------------- dashboard --- */

const globals = readFileSync("apps/web/src/app/globals.css", "utf8");
for (const [name, expected] of Object.entries(webTheme)) {
  const found = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(globals);
  if (!found) problems.push(`apps/web/src/app/globals.css has no --color-${name} (expected ${expected})`);
  else if (found[1].toLowerCase() !== expected) {
    problems.push(`--color-${name} is ${found[1]}, palette says ${expected}`);
  }
}
const declaredTokens = new Set(Object.keys(webTheme));
for (const [, name] of globals.matchAll(/--color-([a-z]+):\s*#/g)) {
  if (!declaredTokens.has(name)) problems.push(`--color-${name} exists in globals.css but not in the palette`);
}
// Body paint is duplicated by hand in the same file; keep it honest.
if (!globals.includes(brand.paper) || !globals.includes(brand.ink)) {
  problems.push("globals.css body rule does not use the paper and ink values");
}

/* ------------------------------------------------------------ public site --- */

const site = readFileSync("apps/site/src/index.css", "utf8");
for (const [name, expected] of Object.entries(sitePalette)) {
  const found = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(site);
  if (!found) problems.push(`apps/site/src/index.css has no ${name} (expected ${expected})`);
  else if (found[1].toLowerCase() !== expected) problems.push(`${name} is ${found[1]}, palette says ${expected}`);
}

/* ----------------------------------------------------------------- mobile --- */

const mobile = readFileSync("apps/mobile/theme.ts", "utf8");
for (const [name, expected] of Object.entries(mobileTheme)) {
  const found = new RegExp(`\\b${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(mobile);
  if (!found) problems.push(`apps/mobile/theme.ts has no ${name} (expected ${expected})`);
  else if (found[1].toLowerCase() !== expected) problems.push(`mobile ${name} is ${found[1]}, palette says ${expected}`);
}

/** The `paper` object is a second, light palette for the gigs screen. */
const paperBlock = /export const paper = \{[\s\S]*?\n\};/.exec(mobile);
if (!paperBlock) {
  problems.push("apps/mobile/theme.ts has no `paper` palette for the gigs screen");
} else {
  for (const [name, expected] of Object.entries(mobilePaper)) {
    const found = new RegExp(`\\b${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(paperBlock[0]);
    if (!found) problems.push(`theme.ts paper has no ${name} (expected ${expected})`);
    else if (found[1].toLowerCase() !== expected) {
      problems.push(`theme.ts paper.${name} is ${found[1]}, palette says ${expected}`);
    }
  }
  const declaredPaper = new Set(Object.keys(mobilePaper));
  for (const [, name] of paperBlock[0].matchAll(/\b([a-zA-Z]+):\s*"#/g)) {
    if (!declaredPaper.has(name)) problems.push(`theme.ts paper.${name} is not in the palette`);
  }
}

/* ------------------------------------------------------------- documents --- */

// Both HTML builders repeat the palette because they are strings. The invoice
// one may import the paper; the service-notice one is asserted through it.
const documents = readFileSync("apps/api/src/common/brand-document.ts", "utf8");
for (const [name, expected] of Object.entries(documentInk)) {
  if (!documents.toLowerCase().includes(expected)) {
    problems.push(`apps/api/src/common/brand-document.ts does not paint ${name} as ${expected}`);
  }
}
const invoiceEmail = readFileSync("apps/api/src/common/invoice-email.ts", "utf8");
if (!/from "\.\/brand-document"/.test(invoiceEmail) || !/\bPAPER\b/.test(invoiceEmail)) {
  problems.push("apps/api/src/common/invoice-email.ts does not build on the shared paper palette");
}

for (const [hex, why] of Object.entries(retired)) {
  // Mobile is allowed its own near-black ground; documents and stylesheets are not.
  const surfaces = {
    site: withoutComments(site),
    globals: withoutComments(globals),
    documents: withoutComments(documents),
    invoiceEmail: withoutComments(invoiceEmail),
  };
  for (const [where, text] of Object.entries(surfaces)) {
    if (text.toLowerCase().includes(hex)) problems.push(`${where} still contains ${hex} — ${why}`);
  }
  // The dark door tool paints on a near-black ground, where paper ink would be
  // unreadable: its declared values are allowed to be the retired ones. The
  // light paper surface is not.
  const allowedOnMobile = new Set([...Object.values(mobileTheme), ...Object.values(mobilePaper)]);
  if (withoutComments(paperBlock?.[0] ?? "").toLowerCase().includes(hex) && !allowedOnMobile.has(hex)) {
    problems.push(`mobile paper still contains ${hex} — ${why}`);
  }
  if (withoutComments(mobile).toLowerCase().includes(hex) && !allowedOnMobile.has(hex)) {
    problems.push(`mobile theme still contains ${hex} — ${why}`);
  }
}

const painted = new Set(hexes(globals).concat(hexes(documents)).concat(hexes(invoiceEmail)));
notes.push(`dashboard + documents paint ${painted.size} distinct values`);

/* ----------------------------------------------------------------- report --- */

for (const note of notes) console.log(`note  ${note}`);
if (problems.length) {
  console.error(`\n${problems.length} palette drift(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log("Palette matches on every surface.");
