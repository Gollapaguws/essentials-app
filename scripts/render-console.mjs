#!/usr/bin/env node
/**
 * Render the console and keep the pixels.
 *
 * Every review round on the light theme ended with "nothing was ever rendered",
 * because the e2e script only checks the signed-out login page. This drives a
 * real Chromium through a signed-in session and writes one screenshot per route
 * per width, so layout, clipping, overlap and chart legibility can be looked at
 * instead of reasoned about.
 *
 * It needs a running dashboard (default http://127.0.0.1:3001) plus an account:
 * set CONSOLE_EMAIL and CONSOLE_PASSWORD. Without Chromium or an account it
 * prints SKIP and exits 0, because neither exists in CI or on a bare checkout.
 *
 * Read-only: it signs in, looks, and leaves. No form is submitted but the login.
 *
 * Run: CONSOLE_EMAIL=… CONSOLE_PASSWORD=… npm run render:console
 *      npm run render:console -- --out artifacts/console --width 1280 --width 390
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { findChromium } from "./lib/chromium.mjs";

const ORIGIN = (process.env.CONSOLE_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
const EMAIL = process.env.CONSOLE_EMAIL ?? "";
const PASSWORD = process.env.CONSOLE_PASSWORD ?? "";
const TIMEOUT_MS = Number(process.env.RENDER_TIMEOUT_MS ?? 30_000);

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const OUT = option("out", "artifacts/console");
const WIDTHS = args
  .map((arg, i) => (arg === "--width" ? Number(args[i + 1]) : null))
  .filter((value) => Number.isFinite(value));
const widths = WIDTHS.length ? WIDTHS : [1280, 390];

/** The screens worth looking at: each one carries its own layout problem. */
const ROUTES = [
  ["overview", "/dashboard"],
  ["events", "/dashboard/events"],
  ["bookings", "/dashboard/bookings"],
  ["door", "/dashboard/door"],
  ["go-live", "/dashboard/go-live"],
  ["statements", "/dashboard/statements"],
  ["mail", "/dashboard/mail"],
  ["notifications", "/dashboard/notifications"],
  ["users", "/dashboard/users"],
  ["venue", "/dashboard/venue"],
  ["account", "/dashboard/account"],
];

const executablePath = findChromium();
if (!executablePath) {
  console.log("SKIP  no Chromium found (set CHROMIUM_PATH) — console not rendered");
  process.exit(0);
}
if (!EMAIL || !PASSWORD) {
  console.log("SKIP  set CONSOLE_EMAIL and CONSOLE_PASSWORD to render a signed-in console");
  process.exit(0);
}

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
});

const shots = [];
const errors = [];

try {
  for (const width of widths) {
    const context = await browser.newContext({
      viewport: { width, height: width < 600 ? 844 : 900 },
      deviceScaleFactor: 1,
      // The theme is fixed light; pin the media queries so the capture cannot
      // depend on the machine that ran it.
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${width}px pageerror: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`${width}px console: ${message.text()}`);
    });

    await page.goto(`${ORIGIN}/dashboard/login`, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
    await page.fill('input[type="email"]', EMAIL);
    await page.fill('input[type="password"]', PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).first().click();
    await page.waitForURL((url) => !/\/login/.test(url.pathname), { timeout: TIMEOUT_MS });

    for (const [name, path] of ROUTES) {
      await page.goto(`${ORIGIN}${path}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
      // Wait for the page's own data to land, not for the network to go idle
      // forever: a skeleton that never resolves is exactly what we want to see.
      await page.waitForTimeout(1200);
      const file = join(OUT, `${name}-${width}.png`);
      await page.screenshot({ path: file, fullPage: true });
      shots.push(file);
      console.log(`shot  ${file}`);
    }

    await context.close();
  }
} finally {
  await browser.close();
}

writeFileSync(
  join(OUT, "manifest.json"),
  `${JSON.stringify({ origin: ORIGIN, widths, routes: ROUTES.map(([name, path]) => ({ name, path })), shots, errors }, null, 2)}\n`,
);

const unreadable = shots.filter((file) => file.endsWith(".png")).length;
console.log(`\nRendered ${unreadable} screenshot(s) into ${OUT}.`);
if (errors.length) {
  console.error(`\n${errors.length} console error(s):`);
  for (const error of errors.slice(0, 20)) console.error(`  ${error}`);
  process.exit(1);
}
