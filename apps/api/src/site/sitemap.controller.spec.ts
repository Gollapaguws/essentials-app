import type { Request } from "express";
import { SitemapController } from "./sitemap.controller";
import type { PublicDjsService } from "./public-djs.service";
import type { PublicEventsService } from "./public-events.service";

const events = {
  list: jest.fn().mockResolvedValue([
    { id: "event-1", date: new Date("2027-03-13T20:00:00.000Z") },
  ]),
} as unknown as PublicEventsService;

const djs = {
  list: jest.fn().mockResolvedValue([{ id: "dj-1" }]),
} as unknown as PublicDjsService;

const controller = new SitemapController(events, djs);

const request = (host: string) => ({ headers: { host } }) as unknown as Request;

describe("SitemapController", () => {
  const original = process.env.SITE_URL;

  beforeEach(() => {
    process.env.SITE_URL = "https://sonus.essentialsedm.com";
  });

  afterAll(() => {
    process.env.SITE_URL = original;
  });

  it("lists the host that was requested, not the configured site", async () => {
    const xml = await controller.sitemap(request("essentialsedm.com"));

    expect(xml).toContain("<loc>https://essentialsedm.com/</loc>");
    expect(xml).toContain("<loc>https://essentialsedm.com/events/event-1</loc>");
    expect(xml).toContain("<loc>https://essentialsedm.com/djs/dj-1</loc>");
    expect(xml).not.toContain("sonus.essentialsedm.com");
  });

  it("keeps www on the apex URL crawlers should index", async () => {
    const xml = await controller.sitemap(request("www.essentialsedm.com"));

    expect(xml).toContain("<loc>https://essentialsedm.com/</loc>");
    // The sitemap namespace is www.sitemaps.org, so only the URLs are checked.
    expect(xml).not.toContain("www.essentialsedm.com");
  });

  it("ignores the port nginx passes through", async () => {
    const xml = await controller.sitemap(request("sonus.essentialsedm.com:443"));

    expect(xml).toContain("<loc>https://sonus.essentialsedm.com/</loc>");
  });

  it("falls back to SITE_URL for a host it does not serve", async () => {
    const xml = await controller.sitemap(request("evil.example.test"));

    expect(xml).toContain("<loc>https://sonus.essentialsedm.com/</loc>");
    expect(xml).not.toContain("evil.example.test");
  });

  it("points robots.txt at this host's sitemap", () => {
    const file = controller.robots(request("essentialsedm.com"));

    expect(file).toContain("Sitemap: https://essentialsedm.com/sitemap.xml");
    expect(file).toContain("Disallow: /dashboard");
    expect(file).not.toContain("sonus.essentialsedm.com");
  });
});
