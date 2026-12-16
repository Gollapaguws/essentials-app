/**
 * Where to go after sign-in when the link that sent the visitor here named a
 * page (`/login?next=/invite/<token>`). The invite page uses this so the
 * invitee lands back on the invite instead of the dashboard's front page.
 *
 * Only a path inside this app counts: `//host` and full URLs would turn the
 * form into an open redirect.
 */
export function nextPath(search: string): string | null {
  const raw = new URLSearchParams(search).get("next");
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw === "/login" || raw.startsWith("/login?") || raw.startsWith("/login/")) return null;
  // A sign-in step is never a destination: it would only loop back here.
  if (raw.startsWith("/auth/")) return null;
  return raw;
}

/**
 * Carry the visitor's return path through a sign-in step
 * (`/auth/mfa?next=/invite/<token>`). A step with no return path stays bare.
 */
export function withNext(path: string, search: string): string {
  const target = nextPath(search);
  if (!target) return path;
  const join = path.includes("?") ? "&" : "?";
  return `${path}${join}next=${encodeURIComponent(target)}`;
}
