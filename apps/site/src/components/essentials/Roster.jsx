import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { API_BASE } from "@/lib/apiBase";
import { genresFor } from "@/data/essentials";

const API_URL = API_BASE;

const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();

/**
 * The roster, photo first, in the same order the API hands it over: DJs with
 * nights booked lead. Each card links to the profile that carries the full bio.
 */
export default function Roster() {
  const [djs, setDjs] = useState([]);

  useEffect(() => {
    fetch(`${API_URL}/site/djs`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setDjs(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  if (!djs.length) return null;

  return (
    <section id="djs" className="ess-sec">
      <span className="ess-micro">THE ROSTER</span>
      <h2 className="ess-h2">THE DJS</h2>

      <div className="ess-dj-grid">
        {djs.map((dj) => (
          <Link key={dj.id} to={`/djs/${dj.id}`} className="ess-dj-card">
            <span className="ess-dj-photo">
              {dj.imageUrl ? (
                <img src={dj.imageUrl} alt={dj.stageName} loading="lazy" />
              ) : (
                <span className="ess-dj-mono" aria-hidden="true">
                  {initials(dj.stageName)}
                </span>
              )}
            </span>
            <span className="ess-dj-name">{dj.stageName}</span>
            {genresFor(dj.stageName) && <span className="ess-dj-genres">{genresFor(dj.stageName)}</span>}
            {dj.bio ? (
              <span className="ess-dj-bio">{dj.bio}</span>
            ) : (
              <span className="ess-dj-bio ess-dj-bio-empty">Profile coming soon.</span>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
