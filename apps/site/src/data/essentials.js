/**
 * Copy and artwork for the ESSENTIALS page.
 *
 * The dates, set times and roster come from the API (they are the same records
 * the SONUS site and the dashboard work from). What lives here is the page's
 * own words: the room chooser, the collective statement and the footer, none of
 * which are data.
 */
import { slides } from "@/data/siteContent";

/** The film stills behind the wordmark, in the order the poster runs them. */
export const heroFrames = slides;

export const gate = {
  kicker: "EST. 2019 — JOHANNESBURG",
  wordmark: "ESSENTIALS",
  sub: "TWO ROOMS. CHOOSE WHERE YOU ENTER.",
  hint: "SELECT A ROOM TO CONTINUE",
  rooms: [
    {
      number: "01",
      name: "ESSENTIALS",
      copy: "The collective, the djs, the dates — every ESSENTIALS event, curated for the rooms we build.",
      domain: "essentialsedm.com",
      href: null,
    },
    {
      number: "02",
      name: "SONUS",
      copy: "The label and live platform — streamed sets, broadcasts and releases from the ESSENTIALS roster.",
      domain: "sonus.essentialsedm.com",
      href: "https://sonus.essentialsedm.com",
    },
  ],
};

export const collective = {
  quote: ["WE BUILD ROOMS,", "NOT PLAYLISTS."],
  paragraphs: [
    "ESSENTIALS is a music events company running warehouse parties, club nights and open-format sessions across South Africa. We book the records that move a floor, not the ones that chase a trend — house, techno, amapiano, hip-hop and everything in between, in the same room, on the same night.",
    "Every event is built the same way: a sound system that can carry a low end, a lineup with range, and a door that stays open until the last record.",
  ],
};

export const join = {
  kicker: "GET THE PULSE",
  title: ["NEVER MISS", "A ROOM."],
  fieldLabel: "Your email",
  cta: "JOIN →",
};

export const footer = {
  left: "© 2026 ESSENTIALS — JOHANNESBURG",
  partner: "PARTNER WITH US →",
  sonus: "SONUS EVENTS →",
};

/**
 * The gold style line under each name on the roster.
 *
 * A DJ profile carries a stage name, a photo and a bio — no genres — so this
 * fills the poster line by name. Renaming a DJ drops the line rather than
 * showing someone else's; the durable fix is a genres field on the profile.
 */
export const djGenres = {
  "DJ RUSS": "UNDERGROUND ELECTRONIC",
  LAULS: "HOUSE · DEEP · PROGRESSIVE · ORGANIC",
  "TRI-PHAZER": "TECH HOUSE · BASS HOUSE",
  BRODIE: "DEEP · PROGRESSIVE · MELODIC · ORGANIC · PSY",
  "CEE SMOOTH": "JACKIN · DEEP · BASS · MINIMAL",
  LUMINYT: "AFRO · PROGRESSIVE · MELODIC HOUSE · TECHNO",
  "REM-OD": "UNDERGROUND ELECTRONIC",
};

export const genresFor = (stageName = "") => djGenres[stageName.toUpperCase()] ?? "";
