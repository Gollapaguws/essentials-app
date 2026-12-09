import { useEffect, useState } from "react";
import { gate } from "@/data/essentials";

const SEEN_KEY = "essentials-room-chosen";

/**
 * The two rooms, on the way in.
 *
 * The page behind it is already rendered, so choosing ESSENTIALS only lifts the
 * gate. Choosing SONUS leaves for the label's site — it is a different room,
 * not another section.
 */
export default function RoomChooser() {
  const [open, setOpen] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.sessionStorage.getItem(SEEN_KEY) !== "1";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e) => e.key === "Escape" && enter();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  });

  const enter = () => {
    setOpen(false);
    try {
      window.sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      // A blocked storage write only costs the visitor this gate again.
    }
  };

  if (!open) return null;

  return (
    <div className="ess-gate" role="dialog" aria-modal="true" aria-label="Choose a room">
      <div className="ess-gate-inner">
        <span className="ess-micro">{gate.kicker}</span>
        <p className="ess-gate-wordmark">{gate.wordmark}</p>
        <span className="ess-gate-rule" aria-hidden="true" />
        <span className="ess-micro">{gate.sub}</span>

        <div className="ess-rooms">
          {gate.rooms.map((room) =>
            room.href ? (
              <a className="ess-room" key={room.name} href={room.href}>
                <span className="ess-room-num">{room.number}</span>
                <span className="ess-room-name">{room.name}</span>
                <span className="ess-room-copy">{room.copy}</span>
                <span className="ess-room-domain">{room.domain} ↗</span>
              </a>
            ) : (
              <button type="button" className="ess-room" key={room.name} onClick={enter}>
                <span className="ess-room-num">{room.number}</span>
                <span className="ess-room-name">{room.name}</span>
                <span className="ess-room-copy">{room.copy}</span>
                <span className="ess-room-domain">{room.domain} ↗</span>
              </button>
            ),
          )}
        </div>

        <span className="ess-micro ess-gate-hint">{gate.hint}</span>
      </div>
    </div>
  );
}
