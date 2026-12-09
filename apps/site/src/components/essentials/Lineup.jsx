import { Link } from "react-router-dom";
import { NEWSLETTER_SIGNUP_URL } from "@/lib/newsletter";

const mailto = (event) =>
  `mailto:bookings@essentials.co.za?subject=${encodeURIComponent(
    `Tickets — ${[event.title, event.displayDate, event.city].filter(Boolean).join(", ")}`,
  )}`;

/**
 * The announced nights, as poster frames. One card per date, then the invite to
 * the list — the lineup is the reason to come back, so it sits above the roster.
 */
export default function Lineup({ events = [] }) {
  const hasEvents = events.length > 0;

  return (
    <section id="lineup" className="ess-sec">
      <span className="ess-micro">{hasEvents ? "SEASON 07" : "DATES TBA"}</span>
      <h2 className="ess-h2">THE LINEUP</h2>

      <div className="ess-strip">
        {hasEvents ? (
          events.map((event) => (
            <article key={event.eventId ?? event.id ?? event.title} className="ess-frame">
              <span className="ess-frame-date">
                {[event.displayDate, event.doors ? `· ${event.doors}` : ""].filter(Boolean).join(" ")}
              </span>
              <span className="ess-frame-title">{event.title}</span>
              <span className="ess-frame-venue">{event.venue ? event.venue.toUpperCase() : ""}</span>

              {Array.isArray(event.artists) && event.artists.length > 0 && (
                <span className="ess-sets">
                  {event.artists.map((dj, i) => (
                    <span className="ess-set" key={`${dj.id ?? dj.name}-${i}`}>
                      <span className="ess-set-name">{dj.name}</span>
                      <span className="ess-set-time">{dj.time}</span>
                    </span>
                  ))}
                </span>
              )}

              <span className="ess-frame-meta">
                <span className="ess-micro">DOORS {event.doors ?? "—"}</span>
                {event.status && <span className="ess-micro">{event.status}</span>}
              </span>

              <span className="ess-frame-actions">
                <Link className="ess-ticket" to={`/events/${event.eventId ?? event.id}`}>
                  VIEW THE NIGHT
                </Link>
                <a className="ess-ticket ess-ticket-quiet" href={mailto(event)}>
                  TICKETS →
                </a>
              </span>
            </article>
          ))
        ) : (
          <article className="ess-frame">
            <span className="ess-frame-date">SEASON 07</span>
            <span className="ess-frame-title">NO DATES ANNOUNCED.</span>
            <span className="ess-frame-venue">—</span>
          </article>
        )}

        <a className="ess-frame ess-frame-cta" href={NEWSLETTER_SIGNUP_URL} target="_blank" rel="noreferrer">
          <span className="ess-micro">Join the list</span>
          <span className="ess-frame-title">JOIN THE LIST</span>
          <span className="ess-micro">→</span>
        </a>
      </div>

      <p className="ess-note">
        Dates are pulled live from SONUS. Full lineups go to the list first.
      </p>
    </section>
  );
}
