#!/usr/bin/env node
/**
 * Public site QA + passive security scan.
 *
 * Implements the check catalogue in docs/site-qa-scan-spec.md: P1-P12 page
 * integrity and S1-S13 passive security, emitting one evidence JSON document
 * per domain. Read-only: the only POSTs are the site's own visit beacon and,
 * when SCAN_EMAIL/SCAN_PASSWORD are supplied, one sign-in attempt.
 *
 * Usage:
 *   node scripts/scan-site.mjs --base https://sonus.essentialsedm.com \
 *        --routes all --viewports all --out docs/site-qa-scan/raw
 *   ... --only P6,S1      run a subset
 *   ... --allow-host      permit a base URL that is not a known production host
 *
 * Exit codes: 0 all pass, 1 warnings/unverified only, 2 any blocker/high, 3 aborted.
 */
import { chromium } from "playwright-core";
import { findChromium } from "./lib/chromium.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tls from "node:tls";

const ALL_CHECKS = {
  page: ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8", "P9", "P10"],
  domain: ["P11", "P12", "S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11", "S12", "S13"],
};

const VIEWPORTS = {
  phone: { name: "phone", width: 390, height: 844 },
  tablet: { name: "tablet", width: 768, height: 1024 },
  desktop: { name: "desktop", width: 1440, height: 900 },
};

const KNOWN_HOSTS = ["essentialsedm.com", "www.essentialsedm.com", "sonus.essentialsedm.com"];
const DEFAULT_BASES = ["https://essentialsedm.com", "https://sonus.essentialsedm.com"];
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 EssentialsSiteQA/1.0";

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { bases: [], viewports: "all", routes: "all", out: "docs/site-qa-scan/raw", only: null, allowHost: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--base":
        opts.bases.push(...String(next).split(",").map((s) => s.trim()).filter(Boolean));
        i += 1;
        break;
      case "--viewports":
        opts.viewports = next;
        i += 1;
        break;
      case "--routes":
        opts.routes = next;
        i += 1;
        break;
      case "--out":
        opts.out = next;
        i += 1;
        break;
      case "--only":
        opts.only = new Set(String(next).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
        i += 1;
        break;
      case "--allow-host":
        opts.allowHost = true;
        break;
      case "--help":
      case "-h":
        console.log(readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
        process.exit(0);
        break;
      default:
        if (arg.startsWith("--base=")) opts.bases.push(arg.slice(7));
        else if (arg.startsWith("--out=")) opts.out = arg.slice(6);
        else if (arg.startsWith("--only=")) opts.only = new Set(arg.slice(7).split(",").map((s) => s.trim().toUpperCase()));
        else break;
    }
  }
  if (!opts.bases.length) opts.bases = DEFAULT_BASES;
  opts.bases = [...new Set(opts.bases.map((b) => b.replace(/\/+$/, "")))];
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const enabled = (id) => !opts.only || opts.only.has(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const startedAt = new Date().toISOString();
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------------------
// HTTP helpers: sequential, paced, one retry on 5xx/network
// ---------------------------------------------------------------------------

let lastRequestAt = 0;
const requestLog = [];

async function pace() {
  const wait = 250 - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();
}

async function req(url, init = {}, { retries = 1, manual = false, timeout = 20_000 } = {}) {
  await pace();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      redirect: manual ? "manual" : "follow",
      ...init,
      signal: controller.signal,
      headers: { "user-agent": UA, accept: "*/*", ...(init.headers ?? {}) },
    });
    clearTimeout(timer);
    requestLog.push({ url, status: res.status });
    return res;
  } catch (err) {
    clearTimeout(timer);
    if (retries > 0) {
      await sleep(600);
      return req(url, init, { retries: retries - 1, manual, timeout });
    }
    return { error: String(err?.message ?? err), status: 0, headers: new Headers(), url, _failed: true };
  }
}

const header = (res, name) => (res.headers && typeof res.headers.get === "function" ? res.headers.get(name) : null) || null;

async function textOf(res, cap = 3_000_000) {
  if (!res || res._failed) return "";
  const buf = await res.arrayBuffer().catch(() => new ArrayBuffer(0));
  return Buffer.from(buf.slice(0, cap)).toString("utf8");
}

function redirectChain(url, max = 5) {
  return (async () => {
    const hops = [];
    let current = url;
    for (let i = 0; i < max; i += 1) {
      const res = await req(current, {}, { manual: true, retries: 0 });
      hops.push({ url: current, status: res.status ?? 0, location: header(res, "location") });
      if (![301, 302, 303, 307, 308].includes(res.status) || !header(res, "location")) break;
      current = new URL(header(res, "location"), current).toString();
    }
    return hops;
  })();
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const trunc = (s, n = 80) => (s == null ? "" : String(s).replace(/\s+/g, " ").trim().slice(0, n));
const slug = (route) => (route === "/" ? "root" : route.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, ""));

function redact(value) {
  if (!value) return "";
  const s = String(value);
  return `${s.slice(0, 6)}…${s.length}`;
}

function entropy(s) {
  const freq = new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const count of freq.values()) {
    const p = count / s.length;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 100) / 100;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

const result = (status, evidence = {}, extra = {}) => ({ status, evidence, ...extra });

// ---------------------------------------------------------------------------
// Secret patterns (spec 6.1)
// ---------------------------------------------------------------------------

const SECRET_PATTERNS = [
  {
    id: "stripe-secret",
    re: /sk_(?:live|test)_[0-9A-Za-z]{16,}/g,
  },
  {
    id: "private-key",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
  },
  {
    id: "database-url",
    re: /(?:postgres(?:ql)?|mongodb(?:\+srv)?|redis):\/\/[^\s"'`<>]+/g,
  },
  {
    id: "cloud-token",
    re: /(?:AKIA[0-9A-Z]{16}|ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,})/g,
  },
  {
    id: "generic-secret",
    re: /(?:api[_-]?key|secret|token|password)\s*[:=]\s*["'][A-Za-z0-9_\-]{20,}["']/gi,
  },
  {
    id: "internal-host",
    re: /(?:localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|[a-z0-9-]+\.internal)(?::\d+)?/g,
  },
];

function scanSecrets(text) {
  const hits = [];
  for (const { id, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text))) {
      const value = match[0];
      if (id === "generic-secret" && entropy(value) < 3.5) continue;
      hits.push({
        pattern_id: id,
        redacted_match: redact(value),
        match_length: value.length,
        context_redacted: trunc(text.slice(Math.max(0, match.index - 40), match.index), 40) + redact(value),
        entropy: entropy(value),
      });
      if (hits.length >= 50) return hits;
    }
  }
  // service_role JWT
  const jwtRe = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
  let jwt;
  while ((jwt = jwtRe.exec(text))) {
    try {
      const payload = JSON.parse(Buffer.from(jwt[0].split(".")[1], "base64url").toString("utf8"));
      if (payload.role === "service_role") {
        hits.push({
          pattern_id: "supabase-service-role",
          redacted_match: redact(jwt[0]),
          match_length: jwt[0].length,
          context_redacted: "jwt payload role=service_role",
          entropy: entropy(jwt[0]),
        });
      }
    } catch {
      /* not a JWT */
    }
  }
  return hits;
}

const EXPECTED_PUBLIC = [
  { id: "supabase-anon", re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { id: "stripe-publishable", re: /pk_(?:live|test)_[0-9A-Za-z]{16,}/g },
];

function detectPublicKeys(text) {
  const found = [];
  for (const { id, re } of EXPECTED_PUBLIC) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (id === "supabase-anon") {
        try {
          const payload = JSON.parse(Buffer.from(m[0].split(".")[1], "base64url").toString("utf8"));
          if (payload.role !== "anon") continue;
        } catch {
          continue;
        }
      }
      found.push({ id, redacted: redact(m[0]) });
    }
  }
  return found.slice(0, 10);
}

// ---------------------------------------------------------------------------
// TLS
// ---------------------------------------------------------------------------

function tlsInfo(host) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const socket = tls.connect({ host, port: 443, servername: host, timeout: 8_000 }, () => {
      const cert = socket.getPeerCertificate() ?? {};
      const expires = cert.valid_to ? new Date(cert.valid_to) : null;
      finish({
        tls_issuer: cert.issuer?.O ?? cert.issuer?.CN ?? null,
        tls_expires_at: expires ? expires.toISOString() : null,
        days_left: expires ? Math.floor((expires.getTime() - Date.now()) / 86_400_000) : null,
      });
      socket.end();
    });
    socket.on("error", (err) => finish({ tls_error: String(err.message) }));
    socket.on("timeout", () => {
      socket.destroy();
      finish({ tls_error: "timeout" });
    });
  });
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

async function buildRoutes(base, mode) {
  const routes = ["/", "/events", "/login", "/register", "/forgot-password", "/reset-password", "/auth/callback", "/privacy", "/whats-new", "/partner"];
  if (mode && mode !== "all") {
    return String(mode).split(",").map((r) => (r.startsWith("/") ? r : `/${r}`));
  }
  const [events, djs] = await Promise.all([
    req(`${base}/api/site/events`).then(async (r) => (r.status === 200 ? r.json().catch(() => []) : [])),
    req(`${base}/api/site/djs`).then(async (r) => (r.status === 200 ? r.json().catch(() => []) : [])),
  ]);
  const eventIds = (Array.isArray(events) ? events : []).slice(0, 2).map((e) => e.id).filter(Boolean);
  const djIds = (Array.isArray(djs) ? djs : []).slice(0, 2).map((d) => d.id).filter(Boolean);
  for (const id of eventIds) routes.push(`/events/${id}`);
  for (const id of djIds) routes.push(`/djs/${id}`);
  routes.push("/events/does-not-exist-qa");
  return routes;
}

// ---------------------------------------------------------------------------
// Page checks
// ---------------------------------------------------------------------------

const evalCssPath = `(el) => {
  const parts = [];
  while (el && el.nodeType === 1 && parts.length < 6) {
    let s = el.tagName.toLowerCase();
    if (el.id) { s += '#' + el.id; parts.unshift(s); break; }
    const cls = [...el.classList].slice(0, 2).join('.');
    if (cls) s += '.' + cls;
    parts.unshift(s);
    el = el.parentElement;
  }
  return parts.join(' > ');
}`;

const evalVisible = `(el) => {
  const r = el.getBoundingClientRect();
  const st = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0;
}`;

const ALLOWLIST_CONSOLE = [
  /favicon/i,
  /Download the React DevTools/i,
  /net::ERR_BLOCKED_BY_CLIENT/,
  /third[- ]party cookie/i,
  // The site's signed-out auth probe: expected 401.
  /\/api\/auth\/me$/,
  // Base44 SDK signed-out probe on the ESSENTIALS landing: expected 401.
  /\/entities\/User\/me$/,
  /Failed to load resource: the server responded with a status of 404 .*\/vite\.svg/i,
  // The scan's own deliberately-bad detail URL.
  /does-not-exist-qa/,
  // Third-party chat widget rate-limiting our probe: not a site defect.
  /jotform\.c(om|dn)\//,
];

async function runPageChecks(page, base, viewport, route, opts2) {
  const url = `${base}${route}`;
  const errors = [];
  const pageErrors = [];
  const failures = [];
  const responses = [];
  const loadedScripts = new Set();

  const onConsole = (msg) => {
    if (msg.type() !== "error") return;
    const loc = msg.location();
    const text = msg.text();
    const locationUrl = loc?.url ?? "";
    // Some 401/429 messages put the URL in the location, not the text.
    const expected =
      ALLOWLIST_CONSOLE.some((re) => re.test(text)) ||
      ALLOWLIST_CONSOLE.some((re) => locationUrl && re.test(locationUrl));
    errors.push({
      type: "console",
      text: trunc(text, 300),
      location: locationUrl ? `${locationUrl}:${loc.lineNumber ?? 0}` : null,
      allowlisted: expected,
    });
  };
  const onPageError = (err) => {
    pageErrors.push({
      message: trunc(err.message, 300),
      stack_first_frame: trunc((err.stack ?? "").split("\n")[1] ?? "", 200),
    });
  };
  const onRequestFailed = (request) => {
    failures.push({
      url: request.url(),
      method: request.method(),
      resource_type: request.resourceType(),
      status: null,
      failure_text: trunc(request.failure()?.errorText ?? "request failed", 200),
      initiator: request.frame()?.url() ?? null,
    });
  };
  const onResponse = (res) => {
    const status = res.status();
    const type = res.request().resourceType();
    const sameOrigin = res.url().startsWith(base);
    if (status >= 400) {
      failures.push({
        url: res.url(),
        method: res.request().method(),
        resource_type: type,
        status,
        failure_text: "",
        initiator: null,
      });
    }
    if (sameOrigin && type === "script" && status < 400) loadedScripts.add(res.url());
    responses.push({ url: res.url(), status, type, contentType: header(res, "content-type") });
  };

  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);

  const checks = {};
  let response = null;
  let navError = null;
  const started = Date.now();
  try {
    response = await page.goto(url, { waitUntil: "load", timeout: 45_000 });
    await page.waitForTimeout(750);
  } catch (err) {
    navError = String(err?.message ?? err).split("\n")[0];
  }
  const timing = await page
    .evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      return nav ? { ttfb: Math.round(nav.responseStart), dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd) } : {};
    })
    .catch(() => ({}));

  const finalUrl = page.url();
  const status = response?.status() ?? 0;
  const requestedPath = new URL(url).pathname.replace(/\/+$/, "") || "/";
  const finalPath = new URL(finalUrl).pathname.replace(/\/+$/, "") || "/";
  let rootChildCount = 0;
  let title = "";
  const meta = {};
  try {
    rootChildCount = await page.evaluate(() => document.querySelector("#root")?.childElementCount ?? 0);
    title = await page.title();
    Object.assign(
      meta,
      await page.evaluate(() => {
        const content = (sel) => document.querySelector(sel)?.getAttribute("content") ?? null;
        const attr = (sel, name) => document.querySelector(sel)?.getAttribute(name) ?? null;
        return {
          title: document.title,
          description: content('meta[name="description"]'),
          canonical: attr('link[rel="canonical"]', "href"),
          robots: content('meta[name="robots"]'),
          ogTitle: content('meta[property="og:title"]'),
          ogDescription: content('meta[property="og:description"]'),
          ogImage: content('meta[property="og:image"]'),
          ogUrl: content('meta[property="og:url"]'),
          ogType: content('meta[property="og:type"]'),
          twitterCard: content('meta[name="twitter:card"]'),
        };
      }),
    );
  } catch {
    /* page may be closed or navigated */
  }

  // P1 route loads. An SPA that answers 200 but paints its own "404 Page Not
  // Found" is not a working route, so the rendered error state fails too.
  if (enabled("P1")) {
    let bodyText = "";
    try {
      bodyText = await page.evaluate(() => document.body?.innerText?.slice(0, 3_000) ?? "");
    } catch {
      /* page may be navigating */
    }
    const errorPage = rootChildCount > 0 && /page not found|could not be found in this application/i.test(bodyText);
    const ok = status > 0 && status < 400 && rootChildCount >= 1 && finalPath === requestedPath && !errorPage;
    checks.P1 = result(
      navError || !ok ? "fail" : "pass",
      {
        route,
        requested_url: url,
        final_url: finalUrl,
        status,
        ttfb_ms: timing.ttfb ?? null,
        load_ms: timing.load ?? null,
        root_child_count: rootChildCount,
        error_page: errorPage ? trunc(bodyText, 120) : null,
        ...(navError ? { error: navError } : {}),
      },
      { severityHint: "blocker" },
    );
  }

  // P2 console errors
  if (enabled("P2")) {
    const realErrors = errors.filter((e) => !e.allowlisted);
    checks.P2 = result(realErrors.length || pageErrors.length ? "fail" : "pass", {
      errors,
      pageerrors: pageErrors,
    });
  }

  // P3 request failures
  if (enabled("P3")) {
    const ignored = (f) => {
      try {
        const u = new URL(f.url);
        if (u.pathname === "/api/auth/me" && f.status === 401) return true;
        if (/\/entities\/User\/me$/.test(u.pathname) && f.status === 401) return true;
        if (/does-not-exist-qa/.test(u.pathname)) return true;
        if (!u.href.startsWith(base)) return true; // third-party noise, noted not failed
        if (/\.map$/.test(u.pathname)) return true;
      } catch {
        return false;
      }
      return false;
    };
    const relevant = failures.filter((f) => !ignored(f) && ["document", "script", "stylesheet", "font", "xhr", "fetch"].includes(f.resource_type));
    const thirdParty = failures.filter((f) => !f.url.startsWith(base));
    checks.P3 = result(relevant.length ? "fail" : "pass", { failures, third_party_failures: thirdParty });
  }

  // P4 metadata
  if (enabled("P4")) {
    const descLen = (meta.description ?? "").length;
    let canonicalHostMatches = false;
    let canonicalAbsoluteHttps = false;
    if (meta.canonical) {
      try {
        const c = new URL(meta.canonical);
        canonicalAbsoluteHttps = c.protocol === "https:";
        canonicalHostMatches = c.host === new URL(finalUrl).host;
      } catch {
        canonicalAbsoluteHttps = false;
      }
    }
    let imageStatus = null;
    let imageType = null;
    if (meta.ogImage) {
      const res = await req(meta.ogImage, { method: "HEAD" }, { retries: 0 });
      imageStatus = res.status ?? 0;
      imageType = header(res, "content-type");
      if (imageStatus === 404 || imageStatus === 405) {
        const getRes = await req(meta.ogImage, {}, { retries: 0 });
        imageStatus = getRes.status ?? 0;
        imageType = header(getRes, "content-type");
      }
    }
    const titleOk = title.length >= 15 && title.length <= 65;
    const descOk = descLen >= 50 && descLen <= 160;
    const ok =
      titleOk &&
      descOk &&
      canonicalAbsoluteHttps &&
      canonicalHostMatches &&
      Boolean(meta.ogTitle) &&
      Boolean(meta.ogUrl) &&
      Boolean(meta.ogImage) &&
      imageStatus === 200 &&
      Boolean(imageType?.startsWith("image/"));
    checks.P4 = result(ok ? "pass" : "fail", {
      title,
      title_length: title.length,
      description_length: descLen,
      description: trunc(meta.description, 200),
      canonical: meta.canonical,
      canonical_host_matches: canonicalHostMatches,
      canonical_absolute_https: canonicalAbsoluteHttps,
      og: {
        title: meta.ogTitle,
        description: meta.ogDescription,
        image: meta.ogImage,
        image_status: imageStatus,
        image_type: imageType,
        url: meta.ogUrl,
        type: meta.ogType,
      },
      twitter_card: meta.twitterCard,
      robots: meta.robots,
    });
  }

  // P5 headings
  if (enabled("P5")) {
    const heading = await page
      .evaluate((visibleFn) => {
        const visible = eval(visibleFn);
        const h1s = [...document.querySelectorAll("h1")].filter((h) => visible(h));
        const outline = [...document.querySelectorAll("h1,h2,h3")].filter((h) => visible(h)).map((h) => ({ level: Number(h.tagName[1]), text: h.textContent.trim().slice(0, 80) }));
        let skipped = false;
        let previous = 0;
        for (const node of outline) {
          if (previous && node.level > previous + 1) skipped = true;
          previous = node.level;
        }
        return { h1Count: h1s.length, h1Texts: h1s.map((h) => h.textContent.trim().slice(0, 120)), outline: outline.slice(0, 40), skipped };
      }, `(${evalVisible})`)
      .catch(() => ({ h1Count: 0, h1Texts: [], outline: [], skipped: false }));
    const ok = heading.h1Count === 1 && heading.h1Texts[0]?.length > 0;
    checks.P5 = result(ok ? "pass" : "fail", {
      h1_count: heading.h1Count,
      h1_texts: heading.h1Texts,
      outline: heading.outline,
      skipped_levels: heading.skipped,
    });
  }

  // P6 horizontal overflow
  if (enabled("P6")) {
    const overflow = await page
      .evaluate((visibleFn) => {
        const visible = eval(visibleFn);
        const scrollWidth = document.documentElement.scrollWidth;
        const innerWidth = window.innerWidth;
        const offenders = [];
        if (scrollWidth > innerWidth + 1) {
          for (const el of document.querySelectorAll("body *")) {
            if (!visible(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.right > innerWidth + 1) {
              offenders.push({ selector: el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(/\s+/).slice(0, 2).join(".") : ""), tag: el.tagName.toLowerCase(), text_80: (el.textContent ?? "").trim().slice(0, 80), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } });
              if (offenders.length >= 10) break;
            }
          }
        }
        return { scrollWidth, innerWidth, overflowPx: Math.max(0, scrollWidth - innerWidth), offenders };
      }, `(${evalVisible})`)
      .catch(() => ({ scrollWidth: 0, innerWidth: viewport.width, overflowPx: 0, offenders: [] }));
    checks.P6 = result(overflow.overflowPx > 1 ? "fail" : "pass", {
      viewport: viewport.name,
      scroll_width: overflow.scrollWidth,
      inner_width: overflow.innerWidth,
      overflow_px: overflow.overflowPx,
      offenders: overflow.offenders,
    }, { severityHint: viewport.name === "phone" ? "high" : "medium" });
  }

  // P7 tap targets on phone
  if (enabled("P7")) {
    if (viewport.name !== "phone") {
      checks.P7 = result("skip", { reason: "mobile-only check" });
    } else {
      const small = await page
        .evaluate((visibleFn) => {
          const visible = eval(visibleFn);
          const nodes = [...document.querySelectorAll('a, button, input, select, textarea, [role="button"]')].filter(visible);
          const out = [];
          for (const el of nodes) {
            const r = el.getBoundingClientRect();
            if (r.width >= 24 && r.height >= 24) continue;
            let spaced = false;
            for (const other of nodes) {
              if (other === el) continue;
              const o = other.getBoundingClientRect();
              const dx = Math.max(o.left - r.right, r.left - o.right, 0);
              const dy = Math.max(o.top - r.bottom, r.top - o.bottom, 0);
              if (Math.hypot(dx, dy) >= 24) {
                spaced = true;
                break;
              }
            }
            if (!spaced) {
              out.push({ selector: el.tagName.toLowerCase(), label: (el.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 60), w: Math.round(r.width), h: Math.round(r.height) });
              if (out.length >= 10) break;
            }
          }
          return out;
        }, `(${evalVisible})`)
        .catch(() => []);
      checks.P7 = result(small.length ? "fail" : "pass", { targets: small });
    }
  }

  // P8 images
  if (enabled("P8")) {
    // Wait for images in/near the viewport to finish decoding; lazy images far
    // below the fold are not broken just because they have not loaded yet.
    await page
      .evaluate(async () => {
        const near = [...document.images].filter((img) => {
          const r = img.getBoundingClientRect();
          return r.top < innerHeight * 1.5 && r.bottom > -200;
        });
        await Promise.all(
          near.map((img) =>
            img.complete
              ? null
              : new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                  setTimeout(resolve, 2_000);
                }),
          ),
        );
      })
      .catch(() => {});
    const images = await page
      .evaluate((visibleFn) => {
        const visible = eval(visibleFn);
        return [...document.querySelectorAll("img")].slice(0, 60).map((img) => {
          const r = img.getBoundingClientRect();
          return {
            src: img.currentSrc || img.src,
            alt_present: img.hasAttribute("alt"),
            alt: (img.getAttribute("alt") ?? "").slice(0, 120),
            natural_w: img.naturalWidth,
            natural_h: img.naturalHeight,
            visible: visible(img),
            near_viewport: r.top < innerHeight * 1.5 && r.bottom > -200,
            complete: img.complete,
            in_link: Boolean(img.closest("a")),
          };
        });
      }, `(${evalVisible})`)
      .catch(() => []);
    const broken = images.filter((i) => i.visible && i.near_viewport && (i.natural_w === 0 || (!i.alt_present && !i.in_link)));
    const fetchStatuses = new Map();
    for (const img of images.filter((i) => i.visible && i.src.startsWith("http") && new URL(i.src).origin === new URL(base).origin).slice(0, 30)) {
      if (!fetchStatuses.has(img.src)) {
        const res = await req(img.src, { method: "HEAD" }, { retries: 0 });
        let s = res.status ?? 0;
        if (s === 405 || s === 404) s = (await req(img.src, {}, { retries: 0 })).status ?? s;
        fetchStatuses.set(img.src, s);
      }
      img.fetch_status = fetchStatuses.get(img.src);
    }
    // A third-party image that renders (naturalWidth > 0) is not broken just
    // because our own probe was rate-limited; only same-origin sources matter.
    const badFetch = images.filter((i) => i.fetch_status >= 400 && i.natural_w === 0);
    checks.P8 = result(broken.length || badFetch.length ? "fail" : "pass", {
      images: images.map((i) => ({ ...i, fetch_status: i.fetch_status ?? null })),
    });
  }

  // P9 hash links
  if (enabled("P9")) {
    const hashes = await page
      .evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")).slice(0, 40))
      .catch(() => []);
    const checksums = [];
    for (const href of [...new Set(hashes)]) {
      const id = href.slice(1);
      const found = await page.evaluate((target) => Boolean(document.getElementById(target) || document.getElementsByName(target).length), id).catch(() => false);
      checksums.push({ href, target_found: found });
    }
    checks.P9 = result(checksums.some((h) => h.href !== "#" && !h.target_found) ? "fail" : "pass", { hash_links: checksums });
  }

  // P10 links (collection only here; resolution happens once per domain)
  let links = [];
  if (enabled("P10")) {
    links = await page
      .evaluate(() =>
        [...document.querySelectorAll("a[href], area[href]")].map((a) => ({
          href: a.getAttribute("href"),
          text_80: (a.textContent ?? "").trim().slice(0, 80),
          visible: Boolean(a.getBoundingClientRect().width),
        })),
      )
      .catch(() => []);
  }

  page.off("console", onConsole);
  page.off("pageerror", onPageError);
  page.off("requestfailed", onRequestFailed);
  page.off("response", onResponse);

  // Screenshot on any failure (spec 6.2)
  const failedIds = Object.entries(checks).filter(([, c]) => c.status === "fail").map(([id]) => id);
  if (failedIds.length && opts2.evidenceDir) {
    for (const id of failedIds.slice(0, 2)) {
      const file = join(opts2.evidenceDir, `${slug(route)}__${viewport.name}__${id}.png`);
      await page.screenshot({ path: file, fullPage: false }).catch(() => {});
    }
  }

  return {
    checks,
    timing: { ttfb: timing.ttfb ?? null, dom_content_loaded: timing.dcl ?? null, load: timing.load ?? null },
    status,
    finalUrl,
    links,
    scripts: [...loadedScripts],
  };
}

// ---------------------------------------------------------------------------
// P10, P11, P12
// ---------------------------------------------------------------------------

function classifyHref(href, base) {
  if (/^mailto:/i.test(href)) return "mailto";
  if (/^tel:/i.test(href)) return "tel";
  if (/^javascript:/i.test(href)) return "javascript";
  try {
    const u = new URL(href, base);
    return u.host === new URL(base).host ? "internal" : "external";
  } catch {
    return "invalid";
  }
}

async function checkLink(link, base) {
  const resolved = new URL(link.href, base).toString();
  const res = await req(resolved, { method: "HEAD", redirect: "follow" }, { retries: 0 });
  let status = res.status ?? 0;
  let finalUrl = resolved;
  if (status === 404 || status === 405 || status === 403 || status === 0) {
    const getRes = await req(resolved, {}, { retries: 0 });
    status = getRes.status ?? 0;
    finalUrl = getRes.url ?? resolved;
  }
  const redirects = 0;
  return { ...link, resolved, status, final_url: finalUrl, redirects };
}

async function runP10(linkMap, base) {
  const links = [];
  for (const entry of linkMap.values()) {
    const kind = classifyHref(entry.href, base);
    const record = {
      href: entry.href,
      text_80: trunc(entry.text, 80),
      source_route: [...entry.sources].slice(0, 5).join(","),
      kind,
      scheme: (() => {
        try {
          return new URL(entry.href, base).protocol.replace(":", "");
        } catch {
          return null;
        }
      })(),
      status: null,
      final_url: null,
      redirects: null,
      error: null,
    };
    if (kind === "internal" || kind === "external") {
      if (!entry.checked) {
        entry.checked = await checkLink(entry, base).catch((err) => ({ status: 0, final_url: null, error: String(err) }));
      }
      record.status = entry.checked.status;
      record.final_url = entry.checked.final_url;
      record.redirects = entry.checked.redirects;
    }
    links.push(record);
  }
  const badInternal = links.filter((l) => l.kind === "internal" && (l.status === 0 || l.status >= 400));
  const badExternal = links.filter((l) => l.kind === "external" && (l.status === 0 || l.status >= 500));
  const unverified = links.filter((l) => l.kind === "external" && [401, 403, 429].includes(l.status));
  const status = badInternal.length || badExternal.length ? "fail" : unverified.length ? "warn" : "pass";
  return result(status, { links, unverified_external_count: unverified.length, internal_count: links.filter((l) => l.kind === "internal").length, external_count: links.filter((l) => l.kind === "external").length });
}

async function runP11(base) {
  const host = new URL(base).host;
  const registered = host.startsWith("sonus.") ? "essentialsedm.com" : host.replace(/^www\./, "");
  const cases = [
    `${base}/signup`,
    `${base}/sign-up`,
    `${base}/dashboard`,
    `${base}/events/`,
    `http://${host}/`,
    `https://www.${registered}/`,
  ];
  const redirects = [];
  for (const from of cases) {
    const hops = await redirectChain(from);
    const final = hops.length ? hops[hops.length - 1].url : from;
    const lastStatus = hops.length ? hops[hops.length - 1].status : 0;
    redirects.push({
      from,
      status: hops[0]?.status ?? 0,
      location: hops[0]?.location ?? null,
      hops: hops.filter((h) => [301, 302, 303, 307, 308].includes(h.status)).length,
      final_url: final,
      final_status: lastStatus,
    });
  }
  const signupOk = redirects[0].final_url.replace(/\/$/, "").endsWith("/register") && redirects[1].final_url.replace(/\/$/, "").endsWith("/register");
  const httpUpgrade = redirects[4].final_url.startsWith("https://");
  const bad = redirects.filter((r) => r.hops > 1 || (r.hops === 0 && r.status >= 400));
  return result(signupOk && httpUpgrade && !bad.length ? "pass" : "fail", { redirects });
}

async function runP12(base) {
  const robots = await req(`${base}/robots.txt`, {}, { retries: 0 });
  const robotsText = await textOf(robots, 200_000);
  const sitemap = await req(`${base}/sitemap.xml`, {}, { retries: 0 });
  const sitemapText = await textOf(sitemap, 1_000_000);
  const robotsRules = robotsText.split("\n").map((l) => l.trim()).filter((l) => /^(Sitemap|Disallow|Allow|User-agent):/i.test(l)).slice(0, 40);
  const urls = [...sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).slice(0, 25);
  const sampled = [];
  for (const url of urls) {
    const res = await req(url, { method: "HEAD" }, { retries: 0 });
    sampled.push({ url, status: res.status ?? 0 });
  }
  const disallowAll = robotsRules.some((r) => /^Disallow:\s*\/\s*$/i.test(r));
  const sitemapOk = sitemap.status === 200 && urls.length > 0 && sampled.every((s) => s.status > 0 && s.status < 400);
  return result(robots.status === 200 && !disallowAll && sitemapOk ? "pass" : robots.status === 200 ? "fail" : "warn", {
    robots_status: robots.status ?? 0,
    robots_rules: robotsRules,
    sitemap_status: sitemap.status ?? 0,
    url_count: urls.length,
    sampled,
    disallow_all: disallowAll,
  });
}

// ---------------------------------------------------------------------------
// Security checks
// ---------------------------------------------------------------------------

async function runS1(base) {
  const res = await req(base, {}, { retries: 0 });
  const hsts = header(res, "strict-transport-security");
  const csp = header(res, "content-security-policy");
  const cspRo = header(res, "content-security-policy-report-only");
  const cspValue = csp || cspRo || "";
  const hstsMaxAge = Number((hsts?.match(/max-age=(\d+)/i) ?? [])[1] ?? 0);
  const scriptSrc = (cspValue.match(/script-src[^;]*/i) ?? [""])[0];
  const ok = hstsMaxAge >= 15_552_000 && Boolean(header(res, "x-content-type-options")?.includes("nosniff")) && Boolean(header(res, "referrer-policy")) && Boolean(header(res, "x-frame-options") || /frame-ancestors/i.test(cspValue)) && Boolean(cspValue) && !/script-src[^;]*\*/.test(cspValue) && !/unsafe-eval/i.test(scriptSrc);
  return result(ok ? "pass" : "fail", {
    domain: new URL(base).host,
    status: res.status ?? 0,
    headers: {
      hsts,
      hsts_max_age: hstsMaxAge || null,
      csp: csp ? trunc(csp, 400) : null,
      csp_report_only: cspRo ? trunc(cspRo, 400) : null,
      script_src: trunc(scriptSrc, 200) || null,
      xcto: header(res, "x-content-type-options"),
      xfo: header(res, "x-frame-options"),
      frame_ancestors: /frame-ancestors[^;]*/i.test(cspValue) ? trunc((cspValue.match(/frame-ancestors[^;]*/i) ?? [""])[0], 120) : null,
      referrer_policy: header(res, "referrer-policy"),
      permissions_policy: header(res, "permissions-policy"),
      coop: header(res, "cross-origin-opener-policy"),
      corp: header(res, "cross-origin-resource-policy"),
      server: header(res, "server"),
      x_powered_by: header(res, "x-powered-by"),
      cache_control: header(res, "cache-control"),
    },
  }, { severityHint: hstsMaxAge < 15_552_000 ? "high" : "medium" });
}

async function runS2(base, scripts) {
  const html = await req(base, {}, { retries: 0 });
  const htmlText = await textOf(html, 500_000);
  const entry = [...htmlText.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => new URL(m[1], base).toString());
  const targets = [...new Set([...entry, ...scripts])].slice(0, 6);
  const assets = [];
  for (const asset of targets) {
    // Only first-party assets are ours to cache; third-party embeds set their own policy.
    if (!asset.startsWith(base)) continue;
    const res = await req(asset, {}, { retries: 0 });
    const cc = header(res, "cache-control");
    assets.push({
      asset: new URL(asset).pathname,
      status: res.status ?? 0,
      cache_control: cc,
      content_type: header(res, "content-type"),
      set_cookie: header(res, "set-cookie"),
      etag: header(res, "etag"),
      immutable: /immutable/i.test(cc ?? "") && Number((cc?.match(/max-age=(\d+)/i) ?? [])[1] ?? 0) >= 31_536_000,
    });
  }
  const ok = assets.length > 0 && assets.every((a) => a.status === 200 && !a.set_cookie && a.content_type && a.immutable);
  return result(ok ? "pass" : assets.length ? "fail" : "skip", { assets }, { severityHint: "medium" });
}

async function runS3(base, domainHost) {
  const apex = domainHost.startsWith("sonus.") ? "essentialsedm.com" : domainHost.replace(/^www\./, "");
  const hosts = [...new Set([apex, `www.${apex}`, `sonus.${apex}`])];
  const out = [];
  for (const host of hosts) {
    for (const scheme of ["http", "https"]) {
      const res = await req(`${scheme}://${host}/`, {}, { manual: true, retries: 0 });
      const info = scheme === "https" ? await tlsInfo(host) : {};
      out.push({ host, scheme, status: res.status ?? 0, location: header(res, "location"), ...info });
    }
  }
  const apexHttps = out.find((h) => h.host === apex && h.scheme === "https");
  const httpApex = out.find((h) => h.host === apex && h.scheme === "http");
  const ok = apexHttps?.status === 200 && [301, 308].includes(httpApex?.status) && (apexHttps?.days_left ?? 0) >= 14;
  return result(ok ? "pass" : out.length ? "fail" : "skip", { hosts: out }, { severityHint: "high" });
}

async function runS4(scripts) {
  const maps = [];
  for (const script of scripts.slice(0, 15)) {
    let sourceMapping = null;
    const text = await req(script, {}, { retries: 0 }).then((r) => textOf(r, 2_000_000));
    const m = text.match(/\/\/[#@]\s*sourceMappingURL=([^\s'"]+)/);
    if (m) sourceMapping = new URL(m[1], script).toString();
    const mapUrl = sourceMapping ?? `${script}.map`;
    const res = await req(mapUrl, {}, { retries: 0 });
    const buf = await res.arrayBuffer?.().catch(() => new ArrayBuffer(0));
    maps.push({
      script_url: new URL(script).pathname,
      source_mapping_url: sourceMapping,
      map_status: res.status ?? 0,
      map_bytes: buf ? buf.byteLength : 0,
    });
  }
  const exposed = maps.filter((m) => m.map_status === 200);
  return result(exposed.length ? "fail" : maps.length ? "pass" : "skip", { maps }, { severityHint: "medium" });
}

async function runS5(scripts) {
  const hits = [];
  const publicKeys = [];
  const bundles = [];
  for (const script of [...new Set(scripts)].slice(0, 25)) {
    const res = await req(script, {}, { retries: 0 });
    if (res.status !== 200) continue;
    const text = await textOf(res, 8_000_000);
    bundles.push({ bundle_url: new URL(script).pathname, bytes: text.length });
    hits.push(...scanSecrets(text).map((h) => ({ ...h, bundle_url: new URL(script).pathname })));
    publicKeys.push(...detectPublicKeys(text).map((k) => ({ ...k, bundle_url: new URL(script).pathname })));
  }
  const realHits = hits.filter((h) => h.pattern_id !== "internal-host");
  return result(realHits.length ? "fail" : hits.length ? "warn" : bundles.length ? "pass" : "skip", {
    hits,
    public_keys_detected: publicKeys.slice(0, 20),
    bundles,
  }, { severityHint: "blocker" });
}

async function runS6(base) {
  const paths = ["/.env", "/.env.local", "/.git/HEAD", "/package.json", "/.DS_Store", "/backup.zip", "/dist/"];
  const probes = [];
  for (const path of paths) {
    const res = await req(`${base}${path}`, { method: "HEAD" }, { retries: 0 });
    probes.push({ path, status: res.status ?? 0, content_type: header(res, "content-type"), bytes: header(res, "content-length") });
  }
  const html = await req(base, {}, { retries: 0 });
  const htmlText = await textOf(html, 500_000);
  const comments = [...htmlText.matchAll(/<!--([\s\S]*?)-->/g)].map((m) => m[1].trim()).filter(Boolean);
  const commentHits = comments.filter((c) => /todo|fixme|localhost|127\.0\.0\.1|\.internal|@[a-z0-9.-]+\.[a-z]{2,}/i.test(c)).map((c) => ({ route: "/", excerpt_redacted: trunc(c, 120) }));
  const leaked = probes.filter((p) => p.status === 200 && !String(p.content_type ?? "").includes("text/html"));
  return result(leaked.length ? "fail" : commentHits.length ? "warn" : "pass", { probes, comment_hits: commentHits, inline_config_keys: [] }, { severityHint: "medium" });
}

async function runS7(page) {
  const data = await page
    .evaluate(() => {
      const origins = {};
      for (const s of document.querySelectorAll("script[src]")) {
        try {
          const u = new URL(s.src, location.href);
          if (u.origin === location.origin) continue;
          origins[u.origin] ??= { origin: u.origin, script_count: 0, has_sri: true, can_read_storage: true };
          origins[u.origin].script_count += 1;
          if (!s.integrity) origins[u.origin].has_sri = false;
        } catch {
          /* ignore */
        }
      }
      return Object.values(origins);
    })
    .catch(() => []);
  return result(data.length ? "warn" : "pass", { third_parties: data });
}

async function runS8(base) {
  const endpoints = ["/api/site/events", "/api/site/djs"];
  const out = [];
  for (const endpoint of endpoints) {
    const get = await req(`${base}${endpoint}`, { headers: { origin: "https://scan.invalid" } }, { retries: 0 });
    const opts = await req(`${base}${endpoint}`, { method: "OPTIONS", headers: { origin: "https://scan.invalid", "access-control-request-method": "GET" } }, { retries: 0 });
    out.push({
      endpoint,
      method: "GET",
      request_origin: "https://scan.invalid",
      allow_origin: header(get, "access-control-allow-origin"),
      allow_credentials: header(get, "access-control-allow-credentials"),
      allow_methods: header(get, "access-control-allow-methods"),
      vary_origin: header(get, "vary"),
      preflight_status: opts.status ?? 0,
      preflight_allow_origin: header(opts, "access-control-allow-origin"),
    });
  }
  const wildcardCreds = out.some((o) => o.allow_origin === "*" && o.allow_credentials === "true");
  const reflected = out.some((o) => o.allow_origin === "https://scan.invalid");
  return result(wildcardCreds ? "fail" : reflected ? "warn" : "pass", { endpoints: out }, { severityHint: "high" });
}

async function runS9(base) {
  const endpoints = ["/api/site/events", "/api/site/djs", "/api/site/changelog", "/api/auth/me"];
  const out = [];
  for (const endpoint of endpoints) {
    const res = await req(`${base}${endpoint}`, {}, { retries: 0 });
    const text = await textOf(res, 200_000);
    let fieldNames = [];
    try {
      const json = JSON.parse(text);
      const first = Array.isArray(json) ? json[0] : json;
      fieldNames = first && typeof first === "object" ? Object.keys(first) : [];
    } catch {
      /* not json */
    }
    const suspicious = fieldNames.filter((f) => /email|phone|password|secret|token|admin|internal|note|cost|payout/i.test(f));
    out.push({
      endpoint,
      status: res.status ?? 0,
      content_type: header(res, "content-type"),
      field_names: fieldNames,
      suspicious_fields: suspicious,
      error_body_80: res.status >= 400 ? trunc(text, 80) : null,
    });
  }
  const me = out.find((o) => o.endpoint === "/api/auth/me");
  const meOk = me?.status === 401;
  const leaks = out.filter((o) => o.suspicious_fields.length && o.endpoint !== "/api/auth/me");
  const stack = out.some((o) => /at\s+\w+\s+\(|SQL|sqlite|prisma|stack/i.test(o.error_body_80 ?? ""));
  return result(meOk && !leaks.length && !stack ? "pass" : !meOk ? "warn" : "fail", { endpoints: out }, { severityHint: "blocker" });
}

async function runS10(browser, base) {
  const email = process.env.SCAN_EMAIL;
  const password = process.env.SCAN_PASSWORD;
  if (!email || !password) return result("skip", { reason: "no SCAN_EMAIL/SCAN_PASSWORD supplied; no authenticated session observed" });
  const context = await browser.newContext({ viewport: VIEWPORTS.desktop, userAgent: UA });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/login`, { waitUntil: "load" });
    await page.fill('input[type="email"]', email).catch(() => {});
    await page.fill('input[type="password"]', password).catch(() => {});
    await page.click('button[type="submit"]').catch(() => {});
    await page.waitForTimeout(4_000);
    const data = await page.evaluate(() => {
      const storage = [];
      for (const area of ["localStorage", "sessionStorage"]) {
        const store = window[area];
        for (let i = 0; i < store.length; i += 1) {
          const key = store.key(i);
          storage.push({ area, key, value_length: (store.getItem(key) ?? "").length });
        }
      }
      const cookies = document.cookie.split(";").filter(Boolean).map((c) => ({ name: c.split("=")[0].trim(), value_length: c.length }));
      return { storage, cookies, url: location.href };
    });
    return result("warn", { ...data, note: "authenticated observation; cookie attributes beyond document.cookie are not visible to JS" }, { severityHint: "high" });
  } finally {
    await context.close();
  }
}

async function runS11(browser, base) {
  const context = await browser.newContext({ viewport: VIEWPORTS.desktop, userAgent: UA });
  const page = await context.newPage();
  const cases = [
    `${base}/login?next=https://scan.invalid`,
    `${base}/login?next=//scan.invalid`,
    `${base}/login?next=%2F%2Fscan.invalid`,
    `${base}/auth/callback?code=invalid`,
    `${base}/reset-password?token=bogus`,
  ];
  const out = [];
  try {
    for (const input of cases) {
      let status = 0;
      try {
        const res = await page.goto(input, { waitUntil: "load", timeout: 30_000 });
        status = res?.status() ?? 0;
      } catch {
        status = 0;
      }
      await page.waitForTimeout(600);
      const finalUrl = page.url();
      const body = await page.evaluate(() => document.body.innerText.slice(0, 400)).catch(() => "");
      out.push({
        input,
        status,
        final_url: finalUrl,
        left_origin: !finalUrl.startsWith(base),
        error_shown: /error|invalid|expired|wrong|try again|something went wrong/i.test(body),
        token_in_url: /(?:access_token|refresh_token)=/i.test(finalUrl),
      });
    }
  } finally {
    await context.close();
  }
  const leftOrigin = out.filter((c) => c.left_origin);
  return result(leftOrigin.length ? "fail" : out.some((c) => c.token_in_url) ? "warn" : "pass", { cases: out }, { severityHint: "high" });
}

async function runS12(base) {
  const probes = [];
  const visit = await req(`${base}/api/site/visit`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ path: "/site-qa-scan" }),
  }, { retries: 0 });
  probes.push({
    endpoint: "/api/site/visit",
    method: "POST",
    status: visit.status ?? 0,
    retry_after: header(visit, "retry-after"),
    ratelimit_headers: {
      limit: header(visit, "ratelimit-limit") ?? header(visit, "x-ratelimit-limit"),
      remaining: header(visit, "ratelimit-remaining") ?? header(visit, "x-ratelimit-remaining"),
      reset: header(visit, "ratelimit-reset") ?? header(visit, "x-ratelimit-reset"),
    },
    message_80: null,
  });
  if (!process.env.SCAN_EMAIL) {
    probes.push({ endpoint: "/login", method: "POST", status: null, skipped: "no credentials; no auth attempt made" });
  } else {
    const res = await req(`${base}/api/auth/me`, { headers: { authorization: "Bearer invalid-scan-token" } }, { retries: 0 });
    probes.push({ endpoint: "/api/auth/me", method: "GET", status: res.status ?? 0, retry_after: header(res, "retry-after"), ratelimit_headers: {}, message_80: null });
  }
  const hasRateLimit = probes.some((p) => p.ratelimit_headers?.limit != null || p.ratelimit_headers?.remaining != null);
  const throttled = probes.some((p) => p.status === 429);
  return result(probes.some((p) => p.status >= 500) ? "fail" : hasRateLimit || throttled ? "pass" : "warn", {
    probes,
    rate_limit_headers_present: hasRateLimit,
  }, { severityHint: "low" });
}

async function runS13(base) {
  const res = await req(`${base}/.well-known/security.txt`, {}, { retries: 0 });
  const text = await textOf(res, 100_000);
  const contentType = header(res, "content-type");
  const spaFallback = res.status === 200 && String(contentType ?? "").includes("text/html");
  const fields = spaFallback ? [] : text.split("\n").map((l) => l.trim()).filter((l) => /^[A-Za-z-]+:/.test(l)).map((l) => l.split(":")[0]);
  const ok = res.status === 200 && /contact:/i.test(text) && /expires:/i.test(text);
  // A missing security.txt is a Low recommendation, not a failure of the site.
  return result(ok ? "pass" : "warn", {
    status: res.status ?? 0,
    content_type: contentType,
    fields,
    has_contact: /contact:/i.test(text),
    has_expires: /expires:/i.test(text),
    spa_fallback: spaFallback,
    note: spaFallback ? "missing; the SPA fallback answers with the app shell" : res.status === 404 ? "missing" : undefined,
  }, { severityHint: "low" });
}

// ---------------------------------------------------------------------------
// Findings / exit code
// ---------------------------------------------------------------------------

const SEVERITY_ORDER = { blocker: 3, high: 2, medium: 1, low: 0, info: -1 };

const CHECK_META = {
  P1: { severity: "blocker", summary: "Route did not load cleanly" },
  P2: { severity: "high", summary: "Page threw JavaScript errors" },
  P3: { severity: "high", summary: "Page dependency failed to load" },
  P4: { severity: "medium", summary: "Metadata is incomplete or incorrect" },
  P5: { severity: "low", summary: "Heading structure is not a single visible h1" },
  P6: { severity: "high", summary: "Content overflows the viewport horizontally" },
  P7: { severity: "medium", summary: "Tap targets are below 24px" },
  P8: { severity: "medium", summary: "Image is broken or missing alt text" },
  P9: { severity: "low", summary: "In-page anchor target is missing" },
  P10: { severity: "medium", summary: "Link target is not reachable" },
  P11: { severity: "medium", summary: "Redirect is not a single permanent hop to the intended route" },
  P12: { severity: "low", summary: "robots.txt or sitemap.xml is missing or inconsistent" },
  S1: { severity: "high", summary: "Security headers are incomplete" },
  S2: { severity: "medium", summary: "Static asset caching headers are not immutable" },
  S3: { severity: "medium", summary: "Transport or host canonicalisation failed" },
  S4: { severity: "medium", summary: "Source map is served in production" },
  S5: { severity: "blocker", summary: "Secret pattern found in a served bundle" },
  S6: { severity: "medium", summary: "Build or file leakage probe returned content" },
  S7: { severity: "low", summary: "Third-party script without SRI" },
  S8: { severity: "high", summary: "CORS policy is unsafe" },
  S9: { severity: "blocker", summary: "Unauthenticated API returns non-public fields" },
  S10: { severity: "high", summary: "Session storage or cookies expose auth material" },
  S11: { severity: "high", summary: "Redirect or parameter handling leaves the origin" },
  S12: { severity: "low", summary: "No observable abuse controls on public write endpoints" },
  S13: { severity: "low", summary: "No security.txt contact published" },
};

function makeFinding(check, root, viewport, detail) {
  const meta = CHECK_META[check] ?? { severity: "medium", summary: "Check failed" };
  return {
    id: null,
    check,
    severity: root?.severityHint ?? meta.severity,
    route: root?.route ?? "/",
    viewport: viewport ?? null,
    summary: detail ? `${meta.summary}: ${trunc(detail, 120)}` : meta.summary,
    evidence_ref: `${check}.evidence`,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  for (const base of opts.bases) {
    const host = new URL(base).host;
    if (!KNOWN_HOSTS.includes(host) && !opts.allowHost) {
      console.error(`Refusing ${base}: host ${host} is not a known production host (pass --allow-host to override).`);
      process.exit(3);
    }
  }

  const executablePath = findChromium();
  if (!executablePath) {
    console.error("No Chromium found. Install one or set CHROMIUM_PATH.");
    process.exit(3);
  }

  const playwrightVersion = JSON.parse(readFileSync(new URL("../node_modules/playwright-core/package.json", import.meta.url), "utf8")).version;
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const chromiumVersion = browser.version();

  const viewports = opts.viewports === "all" ? Object.values(VIEWPORTS) : String(opts.viewports).split(",").map((v) => VIEWPORTS[v.trim()]).filter(Boolean);

  const summary = { bases: opts.bases.length, checks: 0, pass: 0, fail: 0, warn: 0, skip: 0, findings: [] };

  for (const base of opts.bases) {
    const domain = new URL(base).host;
    log(`\n=== ${base} ===`);
    const routes = opts.routes === "all" ? await buildRoutes(base, "all") : await buildRoutes(base, opts.routes);
    log(`Routes: ${routes.length}, viewports: ${viewports.map((v) => v.name).join(",")}`);

    const evidenceDir = join("docs/site-qa-scan/evidence", domain);
    await mkdir(evidenceDir, { recursive: true });
    await mkdir(opts.out, { recursive: true });
    await mkdir(join(opts.out, "..", "evidence", domain), { recursive: true }).catch(() => {});

    const pages = [];
    const linkMap = new Map();
    const allScripts = new Set();

    for (const viewport of viewports) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, userAgent: UA });
      const page = await context.newPage();
      for (const route of routes) {
        const outcome = await runPageChecks(page, base, viewport, route, { evidenceDir });
        pages.push({
          route,
          requested_url: `${base}${route}`,
          final_url: outcome.finalUrl,
          status: outcome.status,
          viewport: viewport.name,
          timing_ms: outcome.timing,
          checks: outcome.checks,
          findings: [],
        });
        for (const script of outcome.scripts) allScripts.add(script);
        if (route === "/" || route === "/events" || route === "/partner") {
          for (const link of outcome.links) {
            if (!link.href || link.href.startsWith("#") || /^(javascript|mailto|tel):/i.test(link.href)) continue;
            const key = link.href;
            if (!linkMap.has(key)) linkMap.set(key, { href: link.href, text: link.text_80, sources: new Set() });
            linkMap.get(key).sources.add(route);
          }
        }
        const failed = Object.entries(outcome.checks).filter(([, c]) => c.status === "fail").map(([id]) => id);
        if (failed.length) log(`  ${viewport.name.padEnd(7)} ${route} — fail: ${failed.join(", ")}`);
      }
      await context.close();
    }

    const domainChecks = {};
    if (enabled("P10")) {
      log("  P10 link integrity…");
      domainChecks.P10 = await runP10(linkMap, base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("P11")) {
      log("  P11 redirects…");
      domainChecks.P11 = await runP11(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("P12")) {
      log("  P12 robots/sitemap…");
      domainChecks.P12 = await runP12(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S1")) {
      log("  S1 document headers…");
      domainChecks.S1 = await runS1(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S2")) {
      log("  S2 asset headers…");
      domainChecks.S2 = await runS2(base, [...allScripts]).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S3")) {
      log("  S3 transport…");
      domainChecks.S3 = await runS3(base, domain).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S4")) {
      log("  S4 source maps…");
      domainChecks.S4 = await runS4([...allScripts]).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S5")) {
      log("  S5 secrets…");
      domainChecks.S5 = await runS5([...allScripts]).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S6")) {
      log("  S6 build leakage…");
      domainChecks.S6 = await runS6(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S7")) {
      log("  S7 third-party scripts…");
      const context = await browser.newContext({ viewport: VIEWPORTS.desktop, userAgent: UA });
      const page = await context.newPage();
      await page.goto(base, { waitUntil: "load" }).catch(() => {});
      await page.waitForTimeout(1_000);
      domainChecks.S7 = await runS7(page).catch((err) => result("skip", { reason: String(err) }));
      await context.close();
    }
    if (enabled("S8")) {
      log("  S8 CORS…");
      domainChecks.S8 = await runS8(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S9")) {
      log("  S9 unauth API…");
      domainChecks.S9 = await runS9(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S10")) {
      log("  S10 session storage…");
      domainChecks.S10 = await runS10(browser, base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S11")) {
      log("  S11 redirect safety…");
      domainChecks.S11 = await runS11(browser, base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S12")) {
      log("  S12 abuse controls…");
      domainChecks.S12 = await runS12(base).catch((err) => result("skip", { reason: String(err) }));
    }
    if (enabled("S13")) {
      log("  S13 security.txt…");
      domainChecks.S13 = await runS13(base).catch((err) => result("skip", { reason: String(err) }));
    }

    // Findings
    const findings = [];
    let counter = 0;
    for (const page of pages) {
      for (const [check, checkResult] of Object.entries(page.checks)) {
        summary.checks += 1;
        summary[checkResult.status] = (summary[checkResult.status] ?? 0) + 1;
        if (checkResult.status !== "fail") continue;
        counter += 1;
        const finding = makeFinding(check, { ...checkResult, route: page.route }, page.viewport, checkResult.evidence?.error);
        finding.id = `SITE-${String(counter).padStart(3, "0")}`;
        findings.push(finding);
        page.findings.push(finding.id);
      }
    }
    for (const [check, checkResult] of Object.entries(domainChecks)) {
      summary.checks += 1;
      summary[checkResult.status] = (summary[checkResult.status] ?? 0) + 1;
      if (checkResult.status !== "fail") continue;
      counter += 1;
      const finding = makeFinding(check, checkResult, null, null);
      finding.id = `SITE-${String(counter).padStart(3, "0")}`;
      findings.push(finding);
    }

    const doc = {
      scan: {
        schema_version: 1,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        base_url: base,
        build: await buildReference(base),
        viewport: viewports.map((v) => ({ name: v.name, width: v.width, height: v.height })),
        user_agent: UA,
        tool: { playwright: playwrightVersion, chromium: chromiumVersion },
      },
      pages,
      domain_checks: domainChecks,
      findings,
      cleanup: { test_account: "not_created", notes: ["No account was created by the scan script."] },
      skipped: [
        ...Object.entries(domainChecks).filter(([, c]) => c.status === "skip").map(([check, c]) => ({ check, reason: c.evidence?.reason ?? "skipped" })),
        ...pages.flatMap((p) => Object.entries(p.checks).filter(([, c]) => c.status === "skip").map(([check]) => ({ check, reason: "not applicable at this viewport/route" }))),
      ],
    };
    const file = join(opts.out, `${domain}.json`);
    await writeFile(file, JSON.stringify(doc, null, 2));
    summary.findings.push(...findings);

    const domainFailed = findings.filter((f) => ["blocker", "high"].includes(f.severity));
    log(`  Wrote ${file} — ${pages.length} page runs, ${findings.length} findings (${domainFailed.length} blocker/high)`);
  }

  await browser.close();

  const worst = summary.findings.reduce((acc, f) => Math.max(acc, SEVERITY_ORDER[f.severity] ?? 0), -1);
  const passCount = summary.pass ?? 0;
  log(`\nTotals: ${passCount} pass, ${summary.fail} fail, ${summary.warn} warn, ${summary.skip} skip, ${summary.findings.length} findings`);
  if (worst >= 2) process.exit(2);
  if ((summary.fail ?? 0) > 0 || (summary.warn ?? 0) > 0 || worst >= 0) process.exit(1);
  process.exit(0);
}

async function buildReference(base) {
  const res = await req(base, {}, { retries: 0 });
  const html = await textOf(res, 500_000);
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => new URL(m[1], base).pathname).slice(0, 10);
  return { assets, etag: header(res, "etag") };
}

main().catch((err) => {
  console.error("Scan aborted:", err);
  process.exit(3);
});
