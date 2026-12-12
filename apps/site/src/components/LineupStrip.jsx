import { Link } from "react-router-dom";
import { NEWSLETTER_SIGNUP_URL } from "@/lib/newsletter";

export default function LineupStrip({ events = [] }) {
  const hasEvents = events.length > 0;

  return (
    <section id="lineup" className="noir-sec">
      <div className="noir-sec-head">
        <span className="noir-micro">
          {hasEvents ? "SEASON 07" : "DATES TBA"}
        </span>
        <h2 className="noir-h2">THE LINEUP</h2>
      </div>

      <div className="noir-strip">
        {hasEvents
          ? events.map((event) => (
              <article key={event.eventId ?? event.id ?? event.title} className="noir-frame">
                <span className="noir-scan" aria-hidden="true" />
                <span className="noir-frame-date">
                  <span className="noir-card-label">Date</span>
                  <span className="noir-frame-date-value">
                    {event.displayDate || "TBA"}
                  </span>
                </span>
                <span className="noir-frame-title">{event.title}</span>
                <span className="noir-micro">
                  {event.city ? `${event.city} — ${event.venue}` : event.venue}
                </span>
                {Array.isArray(event.artists) && event.artists.length > 0 && (
                  <span className="noir-djs">
                    <span className="noir-card-label">Set times</span>
                    {event.artists.map((dj, i) => {
                      const key = `${dj.id ?? dj.name}-${i}`;
                      const content = (
                        <>
                          <span className="noir-dj-name">{dj.name}</span>
                          {dj.time && <span className="noir-dj-time">{dj.time}</span>}
                          {dj.role && (
                            <span className="noir-micro">
                              {dj.role}
                              {dj.bpm ? ` · ${dj.bpm} BPM` : ""}
                            </span>
                          )}
                        </>
                      );
                      return dj.id ? (
                        <Link className="noir-dj" key={key} to={`/djs/${dj.id}`}>
                          {content}
                        </Link>
                      ) : (
                        <span className="noir-dj" key={key}>
                          {content}
                        </span>
                      );
                    })}
                  </span>
                )}
                <span className="noir-frame-meta">
                  <span className="noir-micro">Doors {event.doors}</span>
                  {event.status && <span className="noir-micro">{event.status}</span>}
                </span>
                <Link
                  to={`/events/${event.eventId ?? event.id}`}
                  className="noir-ticket"
                >
                  VIEW THE NIGHT
                </Link>
                <a
                  href={
                    `mailto:bookings@essentials.co.za?subject=${encodeURIComponent(
                      // City is optional on a hand-written card; a missing one used
                      // to put the literal word "undefined" in the mail subject.
                      `Tickets — ${[event.title, event.displayDate, event.city].filter(Boolean).join(", ")}`
                    )}`
                  }
                  className="noir-ticket-link"
                >
                  TICKETS →
                </a>
              </article>
            ))
          : (
            <article className="noir-frame noir-frame-empty">
              <span className="noir-scan" aria-hidden="true" />
              <span className="noir-micro">SEASON 07</span>
              <span className="noir-frame-title">NO DATES ANNOUNCED.</span>
              <span className="noir-frame-meta">
                <span className="noir-micro">Venue —</span>
                <span className="noir-micro">Doors —</span>
              </span>
            </article>
          )}

        <a
          href={NEWSLETTER_SIGNUP_URL}
          target="_blank"
          rel="noreferrer"
          className="noir-frame noir-frame-cta"
        >
          <span className="noir-micro">Join the list</span>
          <span className="noir-frame-title">JOIN THE LIST</span>
          <span className="noir-micro">→</span>
        </a>
      </div>

      {!hasEvents && (
        <>
          <span className="noir-micro noir-lbl-block">Lineup</span>
          <p className="noir-note">
            The next SONUS room is still being built.{" "}
            <a
              href={NEWSLETTER_SIGNUP_URL}
              target="_blank"
              rel="noreferrer"
              className="noir-quiet-link"
            >
              Get on the list
            </a>{" "}
            and you will hear about it before anyone else.
          </p>
        </>
      )}
    </section>
  );
}