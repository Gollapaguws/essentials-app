import { Suspense, lazy, useEffect, useMemo } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useSiteContent } from "@/lib/useSiteContent";
import { SITE_URL } from "@/lib/apiBase";

import SiteNav from "@/components/SiteNav";
import HeroCinema from "@/components/HeroCinema";
import LineupStrip from "@/components/LineupStrip";
import DjShowcase from "@/components/DjShowcase";
import ManifestoQuote from "@/components/ManifestoQuote";
// The room box and its chat pull hls.js and a websocket client behind them.
// Neither is needed to paint the poster, so they load after it.
const LivePanel = lazy(() => import("@/components/LivePanel"));
const LiveChat = lazy(() => import("@/components/LiveChat"));
import SiteFooter from "@/components/SiteFooter";
import { setPageMeta, setStructuredData } from "@/lib/share";

export default function Home() {
  const content = useSiteContent();
  const { search } = useLocation();
  // The front page is a poster, not the full calendar: show the next four
  // nights and let the events page carry the rest.
  const featured = useMemo(
    () => (Array.isArray(content.events) ? content.events : []).slice(0, 4),
    [content.events],
  );
  // Also the catch-all route: landing here resets whatever the last page claimed.
  useEffect(() => {
    setPageMeta({});
  }, []);

  // The announced nights, in the same order they are on the poster. The cards
  // carry a formatted date only, so this links to the nights rather than
  // describing them: a half-filled Event node is worse structured data than
  // none. The full Event markup (with the real ISO start time) is on the night's
  // own page.
  useEffect(() => {
    const listed = featured
      .filter((event) => event?.eventId && event?.title)
      .map((event, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: [event.title, event.venue, event.displayDate].filter(Boolean).join(" · "),
        url: `${SITE_URL}/events/${event.eventId}`,
      }));
    setStructuredData(
      listed.length
        ? {
            "@context": "https://schema.org",
            "@type": "ItemList",
            name: "Upcoming SONUS nights",
            itemListElement: listed,
          }
        : null,
    );
  }, [featured]);

  // GoTrue sends a failed or cancelled OAuth sign-in to the site root rather
  // than to the callback it was given (?error=access_denied&error_description=…).
  // Without this the visitor simply lands on the front page, signed out, with
  // nothing to say why — AuthCallback is the screen that explains it.
  const oauthError = new URLSearchParams(search).get("error");
  if (oauthError) return <Navigate to={`/auth/callback${search}`} replace />;

  return (
    <div className="noir">
      <SiteNav />
      <main>
        <HeroCinema />
        <Suspense fallback={null}>
          <LivePanel idleLoop={content.idleLoop} />
          <LiveChat />
        </Suspense>
        <LineupStrip events={featured} />
        <DjShowcase />
        <ManifestoQuote />
        <section className="noir-sec">
          <div className="noir-sec-head">
            <span className="noir-micro">PARTNER WITH US</span>
            <h2 className="noir-h2">Run your nights on SONUS.</h2>
            <p className="noir-pitch">
              Ticketing, guest list, door and DJ settlements in one room. Tell us about your brand
              and the crowd you hold down — an administrator reviews every application.
            </p>
            <div>
              <Link className="noir-btn" to="/partner">
                APPLY TO PARTNER
              </Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
