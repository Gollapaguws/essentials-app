"use client";

import { useState } from "react";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";
import { Panel } from "@/components/console/Panel";

interface PastSlot {
  id: string;
  label: string;
  startsAt: string;
  endsAt: string;
  fee: number;
  taken: boolean;
  confirmed: boolean;
}

interface ManageEvent {
  id: string;
  title: string;
  date: string;
  venue: { name: string };
  slots: PastSlot[];
}

interface RosterArtist {
  id: string;
  stageName: string;
  user: { name: string | null; email: string };
}

interface Booking {
  id: string;
  slot: string | null;
  performanceFee: number;
}

const past = (iso: string) => new Date(iso).getTime() <= Date.now();

/**
 * Admin: put a gig the app missed on the record.
 *
 * A DJ who played without a booking has no row to confirm, so the normal queue
 * cannot help. This creates the completed booking directly (which is what lets
 * the DJ invoice), and can provision the DJ's account first if they were never
 * registered at all.
 */
export function PastGigPanel() {
  const eventsSource = useResource<ManageEvent[]>("/events/manage/list?limit=200");
  const rosterSource = useResource<RosterArtist[]>("/artists");

  // A past gig can only go on a night whose slot has already ended.
  const events = (eventsSource.data ?? []).filter((event) =>
    event.slots.some((slot) => past(slot.endsAt)),
  );
  const roster = rosterSource.data ?? [];

  const [eventId, setEventId] = useState("");
  const [slotId, setSlotId] = useState("");
  const [artistId, setArtistId] = useState("");
  const [fee, setFee] = useState("");
  const [newDj, setNewDj] = useState(false);
  const [stageName, setStageName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Shown once: the admin passes it to a newly provisioned DJ.
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);

  const event = events.find((row) => row.id === eventId) ?? null;
  const slots = (event?.slots ?? []).filter((slot) => past(slot.endsAt));
  const slot = slots.find((row) => row.id === slotId) ?? null;

  const chooseEvent = (id: string) => {
    setEventId(id);
    setSlotId("");
    setFee("");
    setNotice(null);
    setTemporaryPassword(null);
  };

  const chooseSlot = (id: string) => {
    setSlotId(id);
    const chosen = slots.find((row) => row.id === id);
    setFee(chosen ? String(chosen.fee) : "");
  };

  const reset = () => {
    setSlotId("");
    setArtistId("");
    setFee("");
    setNewDj(false);
    setStageName("");
    setEmail("");
  };

  const record = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault();
    setError(null);
    setNotice(null);
    setTemporaryPassword(null);

    if (!eventId || !slotId) {
      setError("Pick the night and the slot that was played.");
      return;
    }
    if (!newDj && !artistId) {
      setError("Pick the DJ who played, or register a new one.");
      return;
    }
    if (newDj && (!stageName.trim() || !email.trim())) {
      setError("A new DJ needs a stage name and an email address.");
      return;
    }
    const amount = Number(fee);
    if (!Number.isInteger(amount) || amount < 0) {
      setError("The fee must be a whole number of rand, and cannot be negative.");
      return;
    }

    setBusy(true);
    try {
      let djId = artistId;
      let password: string | undefined;

      // Registration first: the booking needs an artist profile to point at.
      if (newDj) {
        const created = await api.post<{
          user: { artistProfileId: string | null };
          temporaryPassword?: string;
        }>("/users", {
          email: email.trim(),
          role: "artist",
          stageName: stageName.trim(),
        });
        if (!created.user.artistProfileId) {
          throw new Error("The account was created but has no DJ profile — add a stage name on Users.");
        }
        djId = created.user.artistProfileId;
        password = created.temporaryPassword;
      }

      const booking = await api.post<Booking>("/artists/bookings/record-past", {
        eventId,
        slotId,
        artistId: djId,
        performanceFee: amount,
      });

      const djLabel = newDj ? stageName.trim() : roster.find((row) => row.id === djId)?.stageName ?? "The DJ";
      setNotice(
        `Recorded ${djLabel} for ${event?.title ?? "the night"} · ${booking.slot ?? slot?.label ?? "the slot"} · R${booking.performanceFee.toLocaleString()}. It is payable now, so they can invoice from Earnings.`,
      );
      setTemporaryPassword(password ?? null);
      reset();
      eventsSource.reload();
      rosterSource.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Record a past gig"
      description="For a DJ who played but was never booked. This creates the completed booking directly, so it counts towards the night's committed spend and the DJ can invoice. Admin only."
    >
      {(error ?? eventsSource.error ?? rosterSource.error) && (
        <p role="alert" className="mb-3 text-sm text-alert">
          {error ?? eventsSource.error ?? rosterSource.error}
        </p>
      )}
      {notice && <p className="mb-3 text-sm text-neon">{notice}</p>}
      {temporaryPassword && (
        <p className="mb-3 rounded-lg border border-line bg-fg/[0.03] px-3 py-2 text-xs text-fg">
          Temporary password for the new DJ (shown once):{" "}
          <code className="font-mono text-neon">{temporaryPassword}</code>
        </p>
      )}

      <form onSubmit={record} className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[10px] uppercase tracking-widest text-muted">Night</span>
          <select
            required
            value={eventId}
            onChange={(e) => chooseEvent(e.target.value)}
            className="console-input mt-1 w-full text-sm"
          >
            <option value="">Choose a night…</option>
            {events.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title} · {new Date(row.date).toLocaleDateString()} · {row.venue.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[10px] uppercase tracking-widest text-muted">Slot played</span>
          <select
            required
            value={slotId}
            disabled={!event}
            onChange={(e) => chooseSlot(e.target.value)}
            className="console-input mt-1 w-full text-sm disabled:opacity-40"
          >
            <option value="">{event ? "Choose the slot…" : "Pick a night first"}</option>
            {slots.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label} · R{row.fee.toLocaleString()}
                {row.confirmed ? " (already confirmed)" : row.taken ? " (applicants)" : ""}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[10px] uppercase tracking-widest text-muted">DJ</span>
          <select
            required={!newDj}
            value={artistId}
            disabled={newDj}
            onChange={(e) => setArtistId(e.target.value)}
            className="console-input mt-1 w-full text-sm disabled:opacity-40"
          >
            <option value="">{newDj ? "Registering a new DJ below" : "Choose the DJ…"}</option>
            {roster.map((row) => (
              <option key={row.id} value={row.id}>
                {row.stageName} · {row.user.email}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-[10px] uppercase tracking-widest text-muted">Fee (R)</span>
          <input
            type="number"
            required
            min={0}
            step={1}
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            className="console-input mt-1 w-full text-sm"
          />
          <span className="mt-1 block text-[11px] text-muted">
            Defaults to the slot's fee; change it if a different amount was agreed.
          </span>
        </label>

        <label className="flex items-center gap-2 self-start sm:col-span-2">
          <input
            type="checkbox"
            checked={newDj}
            onChange={(e) => setNewDj(e.target.checked)}
            className="h-4 w-4"
          />
          <span className="text-xs text-fg">
            This DJ is not registered yet — create their account first
          </span>
        </label>

        {newDj && (
          <>
            <label className="block">
              <span className="text-[10px] uppercase tracking-widest text-muted">Stage name</span>
              <input
                required
                maxLength={120}
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
                placeholder="MONK"
                className="console-input mt-1 w-full text-sm"
              />
            </label>
            <label className="block">
              <span className="text-[10px] uppercase tracking-widest text-muted">Email</span>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="dj@example.com"
                className="console-input mt-1 w-full text-sm"
              />
            </label>
          </>
        )}

        <div className="sm:col-span-2">
          <button
            disabled={busy || !events.length}
            className="console-btn console-btn-primary"
          >
            {busy ? "RECORDING…" : "RECORD GIG"}
          </button>
          {!events.length && !eventsSource.loading && (
            <p className="mt-2 text-[11px] text-muted">
              No ended slots are available to record. A gig can only be backfilled after its slot has finished.
            </p>
          )}
          {slot?.confirmed && (
            <p className="mt-2 text-[11px] text-warn">
              This slot already has a confirmed DJ; choose another slot or cancel that booking first.
            </p>
          )}
        </div>
      </form>
    </Panel>
  );
}
