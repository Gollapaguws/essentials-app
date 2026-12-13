import { Controller, Get, Header, Req } from "@nestjs/common";
import type { Request } from "express";
import { PublicDjsService } from "./public-djs.service";
import { PublicEventsService } from "./public-events.service";

const DEFAULT_SITE = "https://sonus.essentialsedm.com";

/**
 * Hosts this build answers on. The sitemap and robots file are cached and read
 * by crawlers, so a forged `Host` must not be able to publish its own URLs in
 * them: anything else falls back to the configured site.
 */
const KNOWN_HOSTS = new Set([
  "essentialsedm.com",
  "www.essentialsedm.com",
  "sonus.essentialsedm.com",
]);

/**
 * The canonical host for this response.
 *
 * The same API answers on the label and on the apex, and a sitemap that lists
 * the other host's URLs tells a crawler to index the wrong site. `Host` is set
 * by nginx from the requested vhost, so it names the page the visitor is on.
 * Read per request: the env file is loaded during bootstrap, after this module
 * is imported.
 */
function siteUrl(req?: Request): string {
  const host = req?.headers.host?.split(":")[0]?.toLowerCase();
  if (host && KNOWN_HOSTS.has(host)) {
    return `https://${host === "www.essentialsedm.com" ? "essentialsedm.com" : host}`;
  }
  return (process.env.SITE_URL ?? DEFAULT_SITE).replace(/\/$/, "");
}

interface Url {
  path: string;
  lastmod?: string;
  priority: string;
  changefreq: "daily" | "weekly" | "monthly";
}

function xml(urls: Url[], site: string): string {
  const rows = urls
    .map(
      (u) => `  <url>
    <loc>${site}${u.path}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ""}
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${rows}
</urlset>
`;
}

/**
 * The static file in the site root can only name one host, so it named the
 * label and the apex advertised the label's sitemap. The same rules, per host,
 * come from here instead.
 */
function robots(site: string): string {
  return `User-agent: *
Allow: /

# The console, sign-in and the API are for people with accounts, and their
# pages are duplicates of the public site to a crawler.
Disallow: /dashboard
Disallow: /dashboard/
Disallow: /login
Disallow: /register
Disallow: /auth/
Disallow: /reset-password
Disallow: /forgot-password
Disallow: /api/

Sitemap: ${site}/sitemap.xml
`;
}

/**
 * Served at /sitemap.xml and /robots.txt (nginx proxies both here). Generated
 * from live data so a newly announced night is discoverable without a rebuild;
 * the static pages are listed first because they change least.
 */
@Controller("site")
export class SitemapController {
  constructor(
    private readonly events: PublicEventsService,
    private readonly djs: PublicDjsService,
  ) {}

  @Get("sitemap")
  @Header("Content-Type", "application/xml; charset=utf-8")
  @Header("Cache-Control", "public, max-age=900")
  async sitemap(@Req() req: Request): Promise<string> {
    const [events, djs] = await Promise.all([this.events.list(), this.djs.list()]);
    const today = new Date().toISOString().slice(0, 10);

    return xml(
      [
        { path: "/", priority: "1.0", changefreq: "weekly" },
        { path: "/events", priority: "0.9", changefreq: "daily" },
        ...events.map((e) => ({
          path: `/events/${e.id}`,
          lastmod: new Date(e.date).toISOString().slice(0, 10),
          priority: "0.8",
          changefreq: "weekly" as const,
        })),
        ...djs.map((d) => ({
          path: `/djs/${d.id}`,
          lastmod: today,
          priority: "0.6",
          changefreq: "monthly" as const,
        })),
        { path: "/whats-new", priority: "0.4", changefreq: "weekly" as const },
        { path: "/partner", priority: "0.4", changefreq: "monthly" as const },
        { path: "/privacy", priority: "0.2", changefreq: "monthly" as const },
      ],
      siteUrl(req),
    );
  }

  @Get("robots.txt")
  @Header("Content-Type", "text/plain; charset=utf-8")
  @Header("Cache-Control", "public, max-age=900")
  robots(@Req() req: Request): string {
    return robots(siteUrl(req));
  }
}
