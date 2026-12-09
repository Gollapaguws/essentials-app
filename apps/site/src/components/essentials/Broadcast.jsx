import { useEffect, useState } from "react";
import { liveSchedule, liveStatus } from "@/live/live";
import { SONUS_URL } from "@/lib/room";

// A poster bills the room's own clock, not the reader's: a visitor in London
// still reads 19:00 for a Johannesburg set.
const ROOM_TZ = "Africa/Johannesburg";

const dayOf = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-ZA", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone: ROOM_TZ,
  })
    .format(date)
    .replace(/,/g, "")
    .toUpperCase();
};

const clockOf = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-ZA", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: ROOM_TZ,
      })
    : "";

/** `WED 09 DEC · 19:00 – 22:00`, the way a poster bills a window. */
const windowOf = (slot) =>
  slot ? [dayOf(slot.startsAt), [clockOf(slot.startsAt), clockOf(slot.endsAt)].filter(Boolean).join(" – ")].filter(Boolean).join(" · ") : "";

/**
 * What the room is doing right now, and who is on next. Both answers come from
 * the same schedule the SONUS player uses, so the two pages cannot disagree
 * about whether a stream is running.
 */
export default function Broadcast() {
  const [status, setStatus] = useState({ live: false, studioLive: false });
  const [schedule, setSchedule] = useState({ live: false, now: null, next: null });

  useEffect(() => {
    const tick = () => {
      liveStatus().then(setStatus).catch(() => {});
      liveSchedule().then((s) => setSchedule(s ?? {})).catch(() => {});
    };
    tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, []);

  const onAir = Boolean(status.live || status.studioLive || schedule.live);
  const onNow = schedule.now;
  const next = schedule.next;

  return (
    <section id="broadcast" className="ess-sec">
      <span className="ess-micro">SONUS — LIVE FROM THE ROOM</span>
      <h2 className="ess-h2">THE BROADCAST</h2>

      <div className="ess-bcast">
        <div className="ess-bcast-main">
          <span className={`ess-kicker${onAir ? " ess-kicker-live" : ""}`}>{onAir ? "ON AIR" : "OFF AIR"}</span>
          <span className="ess-bcast-title">
            {onAir ? onNow?.title ?? "THE ROOM IS OPEN" : "THE ROOM IS STANDING BY"}
          </span>
          <span className="ess-micro">
            {onAir ? [onNow?.stageName, windowOf(onNow)].filter(Boolean).join(" · ") || "STREAMING NOW" : "NOTHING IS STREAMING RIGHT NOW"}
          </span>
        </div>

        {next && (
          <div className="ess-bcast-next">
            <span className="ess-micro">NEXT UP</span>
            <span className="ess-bcast-sub">{next.title}</span>
            {next.stageName && <span className="ess-micro">{next.stageName}</span>}
            <span className="ess-micro">{windowOf(next)}</span>
          </div>
        )}

        <a className="ess-btn ess-btn-ghost" href={SONUS_URL}>
          {onAir ? "WATCH ON SONUS" : "OPEN SONUS"}
        </a>
      </div>
    </section>
  );
}
