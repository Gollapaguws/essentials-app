import { SITE_URL } from "@/lib/apiBase";
import { isEssentialsRoom } from "@/lib/room";

const SITE = SITE_URL;

// Keep these in step with index.html — that file is what a crawler or an
// unfurler sees before any JavaScript runs, and this is what the browser shows
// afterwards. Two different titles for the same page split the brand signal.
const DEFAULTS = {
  sonus: {
    title: "SONUS — Underground Music Events in South Africa",
    description:
      "SONUS — a South African music events collective. Underground rooms, real sound systems, lineups built for the floor.",
    imageAlt: "SONUS — underground music events across South Africa",
    path: "/",
    qualifier: "Underground",
    tagline: "SONUS brings underground music events to South Africa.",
  },
  essentials: {
    title: "ESSENTIALS — Underground Music Events in South Africa",
    description:
      "ESSENTIALS runs warehouse parties, club nights and open-format sessions across South Africa. Dates, set times and the roster, pulled live.",
    imageAlt: "ESSENTIALS — underground rooms across South Africa",
    path: "/",
    qualifier: "Live Events",
    tagline: "ESSENTIALS runs underground music events across South Africa.",
  },
};

/**
 * The room the browser is actually in.
 *
 * Canonical, `og:url` and the brand suffix have to name the host that was
 * requested: the same bundle answers on sonus.essentialsedm.com and
 * essentialsedm.com, so defaulting to the build-time SITE_URL made every shared
 * route on the apex claim the sonus URL. Read the live origin instead, and fall
 * back to SITE_URL when there is no window (tests, prerender).
 */
function currentRoom() {
  if (typeof window === "undefined") {
    return { ...DEFAULTS.sonus, brand: "SONUS", origin: SITE, image: `${SITE}/og-default.png` };
  }
  const essentials = isEssentialsRoom();
  const origin = window.location.origin;
  return {
    ...(essentials ? DEFAULTS.essentials : DEFAULTS.sonus),
    brand: essentials ? "ESSENTIALS" : "SONUS",
    origin,
    image: `${origin}/og-default.png`,
  };
}

const limit = (value, max) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

// Search engines cut a title at 65 characters and a description at 160, and
// they have nothing to show under about 15 and 50. A route that supplies a short
// name ("Events", a one-word stage name) or a thin bio fell outside those bounds.
const TITLE_MIN = 15;
const TITLE_MAX = 65;
const DESC_MIN = 50;
const DESC_MAX = 160;

/**
 * `"Events" · SONUS` is 14 characters, one short of the {@link TITLE_MIN} cut, so
 * the tail that only exists to be read needs a word on it.
 */
function composeTitle(name, room) {
  if (!name) return limit(room.title, TITLE_MAX);
  const short = `${name} · ${room.brand}`;
  const full = short.length < TITLE_MIN ? `${name} · ${room.brand} ${room.qualifier}` : short;
  return limit(full, TITLE_MAX);
}

/** A thin bio still needs a sentence under it; the room's own tagline supplies it. */
function composeDescription(text, room) {
  const value = (text ?? "").trim();
  if (!value) return limit(room.description, DESC_MAX);
  if (value.length >= DESC_MIN) return limit(value, DESC_MAX);
  return limit(`${value} — ${room.tagline}`, DESC_MAX);
}

/** Create or update a <meta>, keyed by `property=` or `name=`. */
function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href) {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", "canonical");
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

/**
 * Per-page title and share metadata.
 *
 * This is a client-rendered SPA: Google executes the JavaScript and sees these
 * tags, while a social unfurler only reads the served HTML (index.html's
 * front-page defaults). So the tags have to be real elements in <head>, not just
 * a document.title assignment. Call it on mount of every route: a stale event
 * title is worse than a generic one, so the default is applied whenever no page
 * claims the route.
 *
 * `brand` and `origin` override the detected room. Both default to the host that
 * was requested: essentialsedm.com is its own site on the same bundle, so its
 * canonical and its suffix have to name that page instead of the label's.
 *
 * @param {{ title?: string, description?: string, image?: string, imageAlt?: string, path?: string, type?: string, brand?: string, origin?: string }} [meta]
 */
export function setPageMeta({
  title,
  description,
  image,
  imageAlt,
  path,
  type = "website",
  brand,
  origin,
} = {}) {
  const room = currentRoom();
  const resolvedBrand = brand || room.brand;
  const resolvedOrigin = origin || room.origin;
  const resolved = {
    title: composeTitle(title, { ...room, brand: resolvedBrand }),
    description: composeDescription(description, room),
    image: image || room.image,
    imageAlt: imageAlt || room.imageAlt,
    url: `${resolvedOrigin}${path ?? room.path}`,
  };

  document.title = resolved.title;
  upsertMeta("name", "description", resolved.description);
  // Every route starts indexable again; the environments that must not be
  // indexed (an unknown path, a night that no longer exists) opt out after.
  upsertMeta("name", "robots", "index,follow");
  // Structured data belongs to the route that described it. Drop it on every
  // navigation and let that route add its own below.
  setStructuredData(null);

  upsertMeta("property", "og:site_name", resolvedBrand);
  upsertMeta("property", "og:type", type);
  upsertMeta("property", "og:title", resolved.title);
  upsertMeta("property", "og:description", resolved.description);
  upsertMeta("property", "og:image", resolved.image);
  upsertMeta("property", "og:image:alt", resolved.imageAlt);
  upsertMeta("property", "og:url", resolved.url);

  upsertMeta("name", "twitter:card", "summary_large_image");
  upsertMeta("name", "twitter:title", resolved.title);
  upsertMeta("name", "twitter:description", resolved.description);
  upsertMeta("name", "twitter:image", resolved.image);
  upsertMeta("name", "twitter:image:alt", resolved.imageAlt);

  upsertCanonical(resolved.url);
}

/**
 * Route-level structured data (schema.org JSON-LD).
 *
 * Google builds Event rich results from the rendered DOM, so this is injected
 * like the rest of the per-page metadata. Passing null removes it, which every
 * route does when it has nothing to describe — a stale event on a different
 * page is worse than none.
 */
export function setStructuredData(data) {
  const id = "sonus-structured-data";
  document.getElementById(id)?.remove();
  if (!data) return;
  const el = document.createElement("script");
  el.type = "application/ld+json";
  el.id = id;
  el.textContent = JSON.stringify(data);
  document.head.appendChild(el);
}

/**
 * `noindex` is the closest a client-rendered page can get to a real 404: nginx
 * serves the app shell with a 200 for any unknown path, so without this every
 * mistyped URL looks like another copy of the front page.
 */
export function setRobots(content) {
  upsertMeta("name", "robots", content);
}

/** Absolute share-card URL for an event or DJ, served by the API. */
export const shareImage = (apiUrl, kind, id) => `${apiUrl}/site/share/${kind}/${id}`;
