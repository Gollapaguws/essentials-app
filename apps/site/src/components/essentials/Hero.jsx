import { useState } from "react";
import { heroFrames } from "@/data/essentials";
import { SONUS_URL } from "@/lib/room";

/**
 * The opening frame: the wordmark over the film stills, with the poster's
 * billing bars above and below it. The stills advance by hand — an autoplaying
 * background would move under a reader who is still on the first line.
 */
/**
 * The billing bar's middle line. It is deliberately the short phrase, not the
 * site's long tagline: three billing lines have to share one row on a phone.
 */
const BILLING = "ALL SOUND. NO FILLER.";

export default function Hero() {
  const [frame, setFrame] = useState(0);
  const total = heroFrames.length;
  const step = (by) => setFrame((current) => (current + by + total) % total);

  return (
    <section id="top" className="ess-hero">
      <div className="ess-bar">
        <span className="ess-micro">ROLL 07</span>
        <span className="ess-micro">{BILLING}</span>
        <span className="ess-micro">SEASON 07</span>
      </div>

      <div className="ess-stage">
        <img className="ess-stage-img" src={heroFrames[frame]} alt="" aria-hidden="true" />
        <span className="ess-stage-veil" aria-hidden="true" />
        <h1 className="ess-wordmark">ESSENTIALS</h1>

        <div className="ess-stage-foot">
          <span className="ess-micro">SEASON 07</span>
          <div className="ess-slider">
            <button type="button" onClick={() => step(-1)} aria-label="Previous frame" className="ess-arrow">
              ←
            </button>
            <span className="ess-micro ess-count">
              {String(frame + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
            </span>
            <button type="button" onClick={() => step(1)} aria-label="Next frame" className="ess-arrow">
              →
            </button>
          </div>
          <span className="ess-micro">24 FPS</span>
        </div>
      </div>

      <a className="ess-live-band" href={SONUS_URL}>
        LIVE NOW — WATCH ON SONUS
      </a>
    </section>
  );
}
