import { useEffect } from "react";
import { Link } from "react-router-dom";
import "@/components/essentials/essentials.css";

import RoomChooser from "@/components/essentials/RoomChooser";
import Hero from "@/components/essentials/Hero";
import Broadcast from "@/components/essentials/Broadcast";
import Lineup from "@/components/essentials/Lineup";
import Roster from "@/components/essentials/Roster";
import { collective, footer, join } from "@/data/essentials";
import { useSiteContent } from "@/lib/useSiteContent";
import { setPageMeta } from "@/lib/share";
import { NEWSLETTER_SIGNUP_URL } from "@/lib/newsletter";
import { ESSENTIALS_URL, SONUS_URL } from "@/lib/room";

/**
 * ESSENTIALS — the front page of essentialsedm.com.
 *
 * The dates and the roster are the records the dashboard edits, read through
 * the same API the SONUS site uses; the words on the page are its own. Nothing
 * here calls out to the old Base44 app: the only remote assets left are the
 * artwork URLs the rest of the site already ships.
 */
export default function Essentials() {
  const content = useSiteContent();
  // Same poster rule as the SONUS front page: the next four nights from the
  // live SONUS lineup, never the whole calendar.
  const featuredEvents = (Array.isArray(content.events) ? content.events : []).slice(0, 4);

  useEffect(() => {
    setPageMeta({
      title: "Music Events",
      description:
        "ESSENTIALS runs warehouse parties, club nights and open-format sessions across South Africa. Dates, set times and the roster, pulled live.",
      image: `${ESSENTIALS_URL}/og-default.png`,
      imageAlt: "ESSENTIALS — underground rooms across South Africa",
      path: "/",
      brand: "ESSENTIALS",
      origin: ESSENTIALS_URL,
    });
  }, []);

  const openNewsletter = (event) => {
    event.preventDefault();
    window.open(NEWSLETTER_SIGNUP_URL, "_blank", "noopener");
  };

  return (
    <div className="ess">
      <RoomChooser />

      <header className="ess-nav">
        <Link to="/" className="ess-nav-brand">
          ESSENTIALS
        </Link>
        <nav className="ess-nav-links">
          <a href="#lineup">LINEUP</a>
          <a href="#djs">THE DJS</a>
          <a href="#collective">COLLECTIVE</a>
          <a href="#contact">CONTACT</a>
          <a href={SONUS_URL}>SONUS ↗</a>
        </nav>
      </header>

      <main>
        <Hero />
        <Broadcast />
        <Lineup events={featuredEvents} />
        <Roster />

        <section id="collective" className="ess-sec ess-collective">
          <span className="ess-micro">THE COLLECTIVE</span>
          <blockquote className="ess-quote">
            {collective.quote.map((line) => (
              <span key={line}>
                {line}
                <br />
              </span>
            ))}
          </blockquote>
          <div className="ess-cols">
            {collective.paragraphs.map((paragraph) => (
              <p key={paragraph.slice(0, 24)}>{paragraph}</p>
            ))}
          </div>
          <a className="ess-btn" href={`${SONUS_URL}/partner`}>
            PARTNER WITH US →
          </a>
        </section>

        <section className="ess-sec ess-join-wrap">
          <form className="ess-join-card" onSubmit={openNewsletter}>
            <span className="ess-micro">{join.kicker}</span>
            <h2 className="ess-h2 ess-join-title">
              {join.title.map((line) => (
                <span key={line}>
                  {line}
                  <br />
                </span>
              ))}
            </h2>
            <div className="ess-field">
              <input type="email" name="email" required placeholder="YOUR EMAIL" aria-label={join.fieldLabel} />
              <button type="submit" className="ess-btn">
                {join.cta}
              </button>
            </div>
            <span className="ess-micro">SIGN-UP OPENS IN A NEW TAB</span>
          </form>
        </section>
      </main>

      <footer id="contact" className="ess-foot">
        <span className="ess-micro">{footer.left}</span>
        <a className="ess-micro" href={`${SONUS_URL}/partner`}>
          {footer.partner}
        </a>
        <a className="ess-micro" href={SONUS_URL}>
          {footer.sonus}
        </a>
      </footer>
    </div>
  );
}
