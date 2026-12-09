/**
 * Which room the visitor is standing in.
 *
 * One bundle answers on both domains: essentialsedm.com is the ESSENTIALS
 * page, sonus.essentialsedm.com is the label's site. Both put their front page
 * at `/`, so the hostname is the only thing that tells them apart — a path
 * prefix would have meant changing every link already in the wild.
 */
const ESSENTIALS_HOSTS = new Set(["essentialsedm.com", "www.essentialsedm.com"]);

export const isEssentialsRoom = () =>
  typeof window !== "undefined" &&
  ESSENTIALS_HOSTS.has(window.location.hostname.toLowerCase());

/** Absolute origins, so a link or a share card never depends on the current one. */
export const ESSENTIALS_URL = "https://essentialsedm.com";
export const SONUS_URL = "https://sonus.essentialsedm.com";
