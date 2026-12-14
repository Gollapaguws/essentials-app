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
  return raw;
}
