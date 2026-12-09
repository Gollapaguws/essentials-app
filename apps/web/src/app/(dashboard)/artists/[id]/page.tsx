"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";

interface Booking {
  id: string;
  slot: string | null;
  status: string;
  startAt: string;
  endAt: string;
  appliedAt: string | null;
  performanceFee: number;
  travelFee: number;
  event: { id: string; title: string; date: string; status: string; venue: { name: string } };
}

interface ArtistNote {
  id: string;
  body: string;
  updatedAt: string;
}

interface ArtistDetail {
  id: string;
  /** The account behind the profile: renaming goes through the admin users API. */
  userId: string;
  stageName: string;
  bio: string | null;
  imageUrl: string | null;
  travelRatePerKm: number;
  vehicleConsumptionLPer100km: number | null;
  user: { name: string | null; email: string };
  confirmedGigs: number;
  bookings: Booking[];
  note: ArtistNote | null;
}

const statusClass = (status: string) =>
  status === "confirmed" ? "text-neon" : status === "pending" ? "text-warn" : "text-muted";

/** A note is a judgement made at a moment: its age is part of the information. */
function noteAge(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "Updated today";
  if (days === 1) return "Updated yesterday";
  if (days < 30) return `Updated ${days} days ago`;
  const months = Math.round(days / 30);
  return `Updated ${months} month${months === 1 ? "" : "s"} ago`;
}

/** Past this, the note is old enough that the DJ may have changed. */
const NOTE_STALE_DAYS = 90;
const isStale = (iso: string) => Date.now() - new Date(iso).getTime() > NOTE_STALE_DAYS * 86_400_000;

/** Promoter: one DJ in full, with the booking history an application is judged against. */
export default function ArtistDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";
  const [artist, setArtist] = useState<ArtistDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stageName, setStageName] = useState("");
  const [nameState, setNameState] = useState<"idle" | "saving" | "saved">("idle");
  const [nameError, setNameError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteUpdatedAt, setNoteUpdatedAt] = useState<string | null>(null);
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved">("idle");
  const [noteError, setNoteError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api
      .get<ArtistDetail>(`/artists/${id}`)
      .then((a) => {
        setArtist(a);
        setStageName(a.stageName);
        setNote(a.note?.body ?? "");
        setNoteUpdatedAt(a.note?.updatedAt ?? null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  /**
   * The stage name belongs to the account, not the booking: staff rename it
   * through the admin users API so the profile, lineups and invoices agree.
   */
  const saveName = async () => {
    if (!artist) return;
    const next = stageName.trim();
    if (!next || next === artist.stageName) return;
    setNameState("saving");
    setNameError(null);
    try {
      await api.patch(`/users/${artist.userId}/profile`, { stageName: next });
      setArtist({ ...artist, stageName: next });
      setStageName(next);
      setNameState("saved");
    } catch (e) {
      setNameError(errorMessage(e));
      setNameState("idle");
    }
  };

  // An empty body clears the note server-side, so the same button both saves and resets.
  const saveNote = async () => {
    setNoteState("saving");
    setNoteError(null);
    try {
      const saved = await api.patch<{ note: ArtistNote | null }>(`/artists/${id}/note`, { body: note });
      // Server trims, and clearing returns null: mirror both so the age is honest.
      setNote(saved.note?.body ?? "");
      setNoteUpdatedAt(saved.note?.updatedAt ?? null);
      setNoteState("saved");
    } catch (e) {
      setNoteError(errorMessage(e));
      setNoteState("idle");
    }
  };

  return (
    <>
      <TopNav />
      <main className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        <Link href="/applications" className="text-xs text-muted hover:text-neon">
          ← Back to applications
        </Link>
        {error && <p className="text-alert text-sm">{error}</p>}

        {artist && (
          <>
            <section className="border border-line bg-surface rounded-xl p-5 flex flex-wrap gap-5 items-start">
              <div className="w-20 h-20 rounded-full bg-bg border border-line overflow-hidden shrink-0">
                {artist.imageUrl && (
                  <img src={artist.imageUrl} alt={artist.stageName} className="w-full h-full object-cover" />
                )}
              </div>
              <div className="flex-1 min-w-56 space-y-1">
                <h1 className="text-2xl font-black tracking-wide">{artist.stageName}</h1>
                <p className="text-muted text-sm">
                  {artist.user.name ?? "—"} · {artist.user.email}
                </p>
                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label htmlFor="stageName" className="text-[11px] uppercase tracking-widest text-muted">
                      Stage name
                    </label>
                    <input
                      id="stageName"
                      value={stageName}
                      maxLength={80}
                      onChange={(e) => {
                        setStageName(e.target.value);
                        setNameState("idle");
                      }}
                      className="bg-bg border border-line rounded-lg px-3 py-1.5 text-sm"
                    />
                    <button
                      onClick={saveName}
                      disabled={nameState === "saving" || !stageName.trim() || stageName.trim() === artist.stageName}
                      className="bg-neon text-bg font-black rounded-lg px-3 py-1.5 text-xs tracking-widest disabled:opacity-50"
                    >
                      {nameState === "saving" ? "SAVING…" : "SAVE NAME"}
                    </button>
                    {nameState === "saved" && <span className="text-neon text-xs">Saved</span>}
                    {nameError && <span className="text-alert text-xs">{nameError}</span>}
                  </div>
                )}
                <p className="text-sm">
                  Travel: R{artist.travelRatePerKm.toLocaleString()}/km
                  {artist.vehicleConsumptionLPer100km
                    ? ` · ${artist.vehicleConsumptionLPer100km} L/100km`
                    : ""}
                  {" · "}
                  <span className="text-neon">{artist.confirmedGigs} confirmed</span>
                </p>
              </div>
              {artist.bio && <p className="text-muted text-sm w-full whitespace-pre-line">{artist.bio}</p>}
            </section>

            <section className="border border-line bg-surface rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-bold text-neon uppercase text-sm tracking-wider">Private note</h2>
                <span className="text-muted text-xs">
                  Only you can see this — it appears when this DJ applies again.
                </span>
              </div>
              {noteUpdatedAt && (
                <p className={isStale(noteUpdatedAt) ? "text-warn text-xs" : "text-muted text-xs"}>
                  {noteAge(noteUpdatedAt)}
                  {isStale(noteUpdatedAt) ? " — this judgement may be out of date." : ""}
                </p>
              )}
              <textarea
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteState("idle");
                }}
                rows={3}
                maxLength={2000}
                placeholder="How did the last set go? Anything to remember before booking them again."
                className="w-full bg-bg border border-line rounded-lg px-3 py-2 text-sm"
              />
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  onClick={saveNote}
                  disabled={noteState === "saving"}
                  className="bg-neon text-bg font-black rounded-lg px-3 py-1 tracking-widest disabled:opacity-50"
                >
                  {noteState === "saving" ? "SAVING…" : "SAVE NOTE"}
                </button>
                {noteState === "saved" && <span className="text-neon">Saved</span>}
                {!note.trim() && <span className="text-muted">Saving an empty note clears it.</span>}
                {noteError && <span className="text-alert">{noteError}</span>}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="font-bold text-neon uppercase text-sm tracking-wider">Booking history</h2>
              <div className="border border-line rounded-xl overflow-x-auto">
                <table className="w-full text-sm min-w-[640px]">
                  <thead className="bg-surface text-muted uppercase text-xs">
                    <tr>
                      <th className="text-left px-4 py-3">Date</th>
                      <th className="text-left px-4 py-3">Event</th>
                      <th className="text-left px-4 py-3">Venue</th>
                      <th className="text-left px-4 py-3">Slot</th>
                      <th className="text-left px-4 py-3">Fee</th>
                      <th className="text-left px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {artist.bookings.map((b) => (
                      <tr key={b.id} className="border-t border-line">
                        <td className="px-4 py-3">{new Date(b.startAt).toLocaleDateString()}</td>
                        <td className="px-4 py-3">
                          <p className="font-bold">{b.event.title}</p>
                          <p className="text-muted text-xs">{b.event.status}</p>
                        </td>
                        <td className="px-4 py-3">{b.event.venue.name}</td>
                        <td className="px-4 py-3">{b.slot ?? "TBA"}</td>
                        <td className="px-4 py-3">
                          R{(b.performanceFee + b.travelFee).toLocaleString()}
                          {b.travelFee > 0 && (
                            <span className="text-muted text-xs"> (travel R{b.travelFee.toLocaleString()})</span>
                          )}
                        </td>
                        <td className={`px-4 py-3 ${statusClass(b.status)}`}>{b.status}</td>
                      </tr>
                    ))}
                    {!artist.bookings.length && (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-muted">
                          No bookings yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </>
  );
}
