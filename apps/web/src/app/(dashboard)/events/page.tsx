"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";
import { useAuth } from "@/components/AuthProvider";
import { DownloadButton } from "@/components/DownloadButton";
import { ConsolePage } from "@/components/console/ConsolePage";
import { PageHeader } from "@/components/console/PageHeader";
import { Panel } from "@/components/console/Panel";
import { Badge } from "@/components/console/Badge";

/** Matches MAX_PAGE_SIZE on the API: one page fills this screen, and never more. */
const PAGE_SIZE = 200;

interface EventSlotRow {
  id: string;
  label: string;
  fee: number;
  startsAt: string;
  role?: string | null;
  bpmRange?: string | null;
  genres?: string | null;
  taken: boolean;
  confirmed: boolean;
}

interface EventRow {
  id: string; title: string; date: string; status: string; capacity: number;
  venueId: string; revenueSplitPromoterPct: number;
  description: string | null; dressCode: string | null; ticketUrl: string | null; genres: string[] | null;
  budget: number; djFeePerHour: number;
  doorEnabled: boolean; doorFee: number; doorCommitted: number;
  slotCount: number | null; slotMinutes: number | null; slotStartMinute: number | null;
  slots: EventSlotRow[];
  committed: number;
  venue: { name: string };
  _count: { guestLists: number; artistBookings: number; doorBookings: number };
}

interface ApplicationRow {
  id: string;
  slot?: string | null;
  status: string;
  appliedAt?: string;
  performanceFee: number;
  declineReason?: string | null;
  endAt: string;
  artist: { stageName: string; user: { name: string | null; email: string } };
  event: { title: string; date: string; budget: number; committed: number };
}

interface BudgetNight {
  id: string; title: string; date: string; venue: string;
  budget: number; committed: number; remaining: number | null;
  overBudget: boolean; slots: number; confirmedSlots: number;
}

interface BudgetOverview {
  nights: BudgetNight[];
  totals: {
    nights: number; budget: number; committed: number; remaining: number;
    overBudgetNights: number; unbudgetedNights: number;
  };
}

const APP_STATUS: Record<string, string> = {
  pending: "text-warn",
  confirmed: "text-neon",
  completed: "text-neon",
  cancelled: "text-muted",
};

interface VenueOption {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  capacity: number;
  hasLocation: boolean;
  managerId: string | null;
}

interface EventEditForm {
  id: string;
  title: string;
  date: string;
  venueId: string;
  status: string;
  capacity: number;
  description: string;
  dressCode: string;
  ticketUrl: string;
  genres: string;
  revenueSplitPromoterPct: number;
  djFeePerHour: number;
  budget: number;
  doorEnabled: boolean;
  doorFee: number;
  slotCount: number;
  slotMinutes: number;
  slotStart: string;
  /** False for a legacy night with no slot plan: untouched defaults must not create one. */
  hasPlan: boolean;
}

const EVENT_STATUSES = ["draft", "pending_venue_approval", "approved", "live", "completed", "cancelled"] as const;

interface SlotForm {
  eventId: string | null;
  budget: number;
  djFeePerHour: number;
  slotCount: number;
  slotMinutes: number;
  slotStart: string;
}

interface ArcPhase {
  minutes: number;
  role: string;
  bpmRange: string;
  genres: string;
}

interface NightArcResponse {
  phases: ArcPhase[];
  custom: boolean;
  defaults: ArcPhase[];
}

const field = "bg-bg border border-line rounded-lg px-3 py-2";
const EMPTY_SLOTS: SlotForm = { eventId: null, budget: 5000, djFeePerHour: 500, slotCount: 10, slotMinutes: 60, slotStart: "20:00" };

/** What one slot pays: the per-hour rate times its length. Mirrors the API. */
const slotFee = (rate: number, minutes: number) => Math.round((rate * minutes) / 60);

const hhmm = (minutes: number | null) =>
  minutes == null ? "20:00" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** An ISO date as the local value a datetime-local input expects. */
const localDateTime = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Event manager: pick a venue from the list, CRUD, capacity caps, live guest lists. */
export default function EventManager() {
  // Newest first, capped at one page; the API clamps the same ceiling.
  const eventsSource = useResource<EventRow[]>(`/events/manage/list?limit=${PAGE_SIZE}`);
  const events = eventsSource.data ?? [];
  const venuesSource = useResource<VenueOption[]>("/venues/options");
  const venues = venuesSource.data ?? [];
  const [form, setForm] = useState({
    title: "",
    venueId: "",
    date: "",
    capacity: 100,
    budget: 5000,
    djFeePerHour: 500,
    slotCount: 10,
    slotMinutes: 60,
    slotStart: "20:00",
    doorEnabled: false,
    doorFee: 0,
  });
  // Re-planning an existing night uses the same fields, prefilled from the event.
  const [slots, setSlots] = useState<SlotForm>(EMPTY_SLOTS);
  // Per-slot fee overrides, keyed by slot id, for the expanded plan panel.
  const [slotDrafts, setSlotDrafts] = useState<Record<string, number>>({});
  // One event's editable fields, opened inline from its row.
  const [edit, setEdit] = useState<EventEditForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Money across every upcoming night, not just the one being planned. A door-only
  // account can read the night list but not the budgets, so the 403 is ignored.
  const budgetOverview = useResource<BudgetOverview>("/events/budgets").data;
  // ?focus=<id> is how the ⌘K palette points at one night in a long table.
  const [focusId, setFocusId] = useState<string | null>(null);
  // One event's DJ applications, opened inline from its row.
  const [appsFor, setAppsFor] = useState<string | null>(null);
  const [apps, setApps] = useState<ApplicationRow[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [deciding, setDeciding] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";
  // The API's PATCH /events/:id allowlist is open to the night's promoter and venue.
  const canEditEvents =
    isAdmin || me?.user.role === "promoter" || me?.user.role === "venue_manager";
  // Promoters shape the arc their own slot plans are tagged with, but the API
  // only serves it to the SONUS promoter account and admins. A 403 means this
  // promoter has no arc panel, so the section renders only once the fetch lands.
  const canEditArc = isAdmin || me?.user.role === "promoter";
  const arcSource = useResource<NightArcResponse>(canEditArc ? "/events/night-arc" : null);
  const [arc, setArc] = useState<ArcPhase[] | null>(null);
  const [arcDefaults, setArcDefaults] = useState<ArcPhase[]>([]);
  const [arcNotice, setArcNotice] = useState<string | null>(null);
  const [arcSaving, setArcSaving] = useState(false);

  const selectedVenue = venues.find((v) => v.id === form.venueId) ?? null;
  // Managing the venue means there is nobody else to approve the night: the API
  // approves it on creation and calls the DJ roster straight away.
  const venueIsMine = !!selectedVenue?.managerId && selectedVenue.managerId === me?.user.sub;

  const load = () => eventsSource.reload();

  useEffect(() => {
    setFocusId(new URLSearchParams(window.location.search).get("focus"));
  }, []);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`event-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [focusId, events.length]);

  // The arc is edited locally, so the server copy seeds a draft rather than being
  // bound to the fields.
  useEffect(() => {
    if (!arcSource.data) {
      setArc(null);
      return;
    }
    setArc(arcSource.data.phases);
    setArcDefaults(arcSource.data.defaults);
  }, [arcSource.data]);

  const saveArc = async () => {
    if (!arc) return;
    setArcSaving(true);
    setArcNotice(null);
    setError(null);
    try {
      const saved = await api.patch<NightArcResponse>("/events/night-arc", { phases: arc });
      setArc(saved.phases);
      setArcNotice("Saved — new slot plans use this arc.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setArcSaving(false);
    }
  };

  const editPhase = (index: number, patch: Partial<ArcPhase>) => {
    setArc((current) =>
      current ? current.map((phase, i) => (i === index ? { ...phase, ...patch } : phase)) : current,
    );
  };

  const pickVenue = (venueId: string) => {
    const venue = venues.find((v) => v.id === venueId) ?? null;
    // Never start above the venue's own cap: the API rejects it.
    setForm((f) => ({
      ...f,
      venueId,
      capacity: venue ? Math.min(f.capacity || venue.capacity, venue.capacity) : f.capacity,
    }));
  };

  const cancel = async (event: EventRow) => {
    const label = `${event.title} (${new Date(event.date).toLocaleDateString()})`;
    if (!window.confirm(`Cancel ${label}?\n\nGuest lists and door scans stay; the night just drops off the guest feed and reminders.`)) return;
    setError(null);
    try {
      await api.post(`/events/${event.id}/cancel`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const reopen = async (event: EventRow) => {
    setError(null);
    try {
      await api.post(`/events/${event.id}/reopen`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async (event: EventRow) => {
    const label = `${event.title} (${new Date(event.date).toLocaleDateString()})`;
    if (!window.confirm(`Delete ${label}?\n\nIts guest list, chat and promotions go with it. This cannot be undone.`)) return;
    setError(null);
    try {
      await api.del(`/events/${event.id}`);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post("/events", { ...form, date: new Date(form.date).toISOString() });
      setForm({ ...form, title: "", venueId: "", date: "" });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const openEdit = (event: EventRow) => {
    setError(null);
    setSlots(EMPTY_SLOTS);
    setEdit({
      id: event.id,
      title: event.title,
      date: localDateTime(event.date),
      venueId: event.venueId,
      status: event.status,
      capacity: event.capacity,
      description: event.description ?? "",
      dressCode: event.dressCode ?? "",
      ticketUrl: event.ticketUrl ?? "",
      genres: (event.genres ?? []).join(", "),
      revenueSplitPromoterPct: event.revenueSplitPromoterPct,
      djFeePerHour: event.djFeePerHour,
      budget: event.budget,
      doorEnabled: event.doorEnabled,
      doorFee: event.doorFee,
      slotCount: event.slotCount ?? 10,
      slotMinutes: event.slotMinutes ?? 60,
      slotStart: hhmm(event.slotStartMinute),
      hasPlan: event.slotCount != null,
    });
  };

  // A night moved to a smaller room must shed capacity before the API sees it.
  const pickEditVenue = (venueId: string) => {
    const venue = venues.find((v) => v.id === venueId) ?? null;
    setEdit((current) =>
      current
        ? {
            ...current,
            venueId,
            capacity: venue ? Math.min(current.capacity || venue.capacity, venue.capacity) : current.capacity,
          }
        : current,
    );
  };

  const saveEdit = async () => {
    if (!edit) return;
    if (!edit.title.trim()) {
      setError("An event needs a title.");
      return;
    }
    if (Number.isNaN(new Date(edit.date).getTime())) {
      setError("Pick a valid date and time for the event.");
      return;
    }
    if (edit.capacity < 1) {
      setError("Capacity must be at least 1.");
      return;
    }
    if (edit.revenueSplitPromoterPct < 0 || edit.revenueSplitPromoterPct > 100) {
      setError("The revenue split must be between 0 and 100.");
      return;
    }
    if (edit.djFeePerHour < 0 || edit.budget < 0 || (edit.doorEnabled && edit.doorFee < 0)) {
      setError("Fees and budgets cannot be negative. Use 0 for a free gig.");
      return;
    }
    setSavingEdit(true);
    setError(null);
    try {
      const { id, genres, hasPlan, status, slotCount, slotMinutes, slotStart, ...fields } = edit;
      // Only send a slot plan the night already has, or one the promoter just
      // changed — saving a title must not create slots on a legacy night.
      const plan =
        hasPlan || slotCount !== 10 || slotMinutes !== 60 || slotStart !== "20:00"
          ? { slotCount, slotMinutes, slotStart }
          : {};
      await api.patch(`/events/${id}`, {
        ...fields,
        ...plan,
        ...(isAdmin ? { status } : {}),
        date: new Date(edit.date).toISOString(),
        genres: genres.split(",").map((g) => g.trim()).filter(Boolean),
        doorFee: edit.doorEnabled ? edit.doorFee : 0,
      });
      setEdit(null);
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const openSlots = (event: EventRow) => {
    setError(null);
    setEdit(null);
    setSlots({
      eventId: event.id,
      budget: event.budget,
      // 0 is a deliberate free night; only an event with no plan at all gets the R500 default.
      djFeePerHour: event.slotCount ? event.djFeePerHour : 500,
      slotCount: event.slotCount ?? 10,
      slotMinutes: event.slotMinutes ?? 60,
      slotStart: hhmm(event.slotStartMinute),
    });
  };

  const saveSlots = async () => {
    if (!slots.eventId) return;
    setError(null);
    try {
      const { eventId, ...plan } = slots;
      await api.patch(`/events/${eventId}/slots`, plan);
      setSlots(EMPTY_SLOTS);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const saveSlotFee = async (slotId: string, current: number) => {
    if (!slots.eventId) return;
    setError(null);
    try {
      await api.patch(`/events/${slots.eventId}/slots/${slotId}/fee`, { fee: slotDrafts[slotId] ?? current });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const toggleApplications = async (event: EventRow) => {
    if (appsFor === event.id) {
      setAppsFor(null);
      return;
    }
    setAppsFor(event.id);
    setApps([]);
    await loadApplications(event.id);
  };

  const loadApplications = async (eventId: string) => {
    setAppsLoading(true);
    setAppsError(null);
    try {
      setApps(await api.get<ApplicationRow[]>(`/artists/applications?eventId=${eventId}`, { cache: "no-store" }));
    } catch (err) {
      setAppsError(errorMessage(err));
    } finally {
      setAppsLoading(false);
    }
  };

  /** Same decision the Applications page makes: confirm the slot, or decline with an optional reason. */
  const decideApplication = async (eventId: string, id: string, confirm: boolean) => {
    setAppsError(null);
    setNotice(null);
    setDeciding(id);
    try {
      await api.post(`/artists/applications/${id}/decide`, {
        confirm,
        reason: reasons[id]?.trim() || undefined,
      });
      setReasons((prev) => ({ ...prev, [id]: "" }));
      await loadApplications(eventId);
      await load(); // committed spend and the applicant count moved
    } catch (err) {
      setAppsError(errorMessage(err));
    } finally {
      setDeciding(null);
    }
  };

  /** Admin only: approval already sends the DJ call, so this is the explicit re-send. */
  const resendDjCall = async (event: EventRow) => {
    if (!window.confirm(`Send the DJ call for ${event.title} to every DJ?\n\nThey get an in-app notification and a Telegram message where linked.`)) return;
    setError(null);
    setNotice(null);
    try {
      const { notified } = await api.post<{ notified: number }>(`/events/${event.id}/announce`);
      setNotice(`DJ call for ${event.title} re-sent to ${notified} DJ${notified === 1 ? "" : "s"}.`);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const repeatWeekly = async (event: EventRow) => {
    const raw = window.prompt("Create how many weekly copies? (1–12)", "4");
    if (!raw) return;
    const weeks = Number(raw);
    if (!Number.isInteger(weeks) || weeks < 1 || weeks > 12) return;
    setError(null);
    try {
      await api.post(`/events/${event.id}/repeat`, { weeks });
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const planFee = slotFee(form.djFeePerHour, form.slotMinutes);
  const planTotal = planFee * form.slotCount;
  // Door money is part of the same ceiling, not an extra pot.
  const planDoor = form.doorEnabled ? Math.max(0, form.doorFee) : 0;
  const planGrandTotal = planTotal + planDoor;
  const editFee = slotFee(slots.djFeePerHour, slots.slotMinutes);
  const editTotal = editFee * slots.slotCount;

  return (
    <ConsolePage size="xl">
      <PageHeader
        eyebrow="Night ops / Calendar"
        title="EVENT MANAGER"
        description="Plan the night, price the slots and keep the booking pipeline moving."
        actions={<Badge tone="info">{events.length} nights</Badge>}
      />
      {events.length === PAGE_SIZE && (
        <p className="text-warn text-xs">
          Showing the {PAGE_SIZE} most recent nights — older nights stay in the database and export.
        </p>
      )}
      {(error ?? eventsSource.error ?? venuesSource.error) && (
        <p role="alert" className="text-alert text-sm">
          {error ?? eventsSource.error ?? venuesSource.error}
        </p>
      )}
      {notice && <p className="text-neon text-sm">{notice}</p>}

      {budgetOverview && budgetOverview.nights.length > 0 && (
        <section className="console-panel console-panel-body space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold text-neon uppercase tracking-wider">Remaining budget · upcoming nights</h2>
            <p className="text-xs text-muted">
              {budgetOverview.totals.nights} night{budgetOverview.totals.nights === 1 ? "" : "s"} ·{" "}
              R{budgetOverview.totals.committed.toLocaleString()} committed ·{" "}
              <span className={budgetOverview.totals.remaining < 0 ? "text-warn" : "text-neon"}>
                R{budgetOverview.totals.remaining.toLocaleString()} {budgetOverview.totals.remaining < 0 ? "over" : "left"}
              </span>
              {budgetOverview.totals.budget > 0 ? ` of R${budgetOverview.totals.budget.toLocaleString()}` : ""}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-muted uppercase text-[10px] tracking-widest">
                <tr>
                  <th className="text-left py-2">Night</th>
                  <th className="text-left py-2">Date</th>
                  <th className="text-right py-2">Slots filled</th>
                  <th className="text-right py-2">Committed</th>
                  <th className="text-right py-2">Room left</th>
                </tr>
              </thead>
              <tbody>
                {budgetOverview.nights.map((n) => (
                  <tr key={n.id} className="border-t border-line">
                    <td className="py-2">
                      <span className="font-bold">{n.title}</span>
                      <span className="text-muted text-xs"> · {n.venue}</span>
                    </td>
                    <td className="py-2 text-muted">{new Date(n.date).toLocaleDateString()}</td>
                    <td className="py-2 text-right tabular-nums text-muted">{n.confirmedSlots}/{n.slots}</td>
                    <td className="py-2 text-right tabular-nums">R{n.committed.toLocaleString()}</td>
                    <td className={`py-2 text-right tabular-nums ${n.overBudget ? "text-warn" : n.remaining == null ? "text-muted" : "text-neon"}`}>
                      {n.remaining == null ? "no ceiling" : n.overBudget ? `R${Math.abs(n.remaining).toLocaleString()} over` : `R${n.remaining.toLocaleString()}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {budgetOverview.totals.overBudgetNights > 0 && (
            <p className="text-warn text-xs">
              {budgetOverview.totals.overBudgetNights} night{budgetOverview.totals.overBudgetNights === 1 ? " is" : "s are"} over
              the ceiling — raise the budget on that night or decline a DJ before confirming anyone else.
            </p>
          )}
          {budgetOverview.totals.unbudgetedNights > 0 && (
            <p className="text-muted text-xs">
              {budgetOverview.totals.unbudgetedNights} night{budgetOverview.totals.unbudgetedNights === 1 ? " has" : "s have"} no
              budget ceiling, so confirmations there are not capped.
            </p>
          )}
        </section>
      )}

      {arcSource.data && arc && (
        <section className="console-panel console-panel-body space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold text-neon uppercase tracking-wider">Night arc</h2>
            <p className="text-xs text-muted">
              Each slot is tagged by where it starts. Changes apply to plans you make from now on;
              nights already planned keep their tags.
            </p>
          </div>
          <div className="hidden md:grid md:grid-cols-[5rem_1fr_7rem_1.5fr] gap-2 text-[10px] uppercase tracking-widest text-muted">
            <span>Minutes</span>
            <span>Role</span>
            <span>BPM</span>
            <span>Genres</span>
          </div>
          {arc.map((phase, i) => (
            <div key={i} className="grid grid-cols-1 md:grid-cols-[5rem_1fr_7rem_1.5fr] gap-2">
              <input
                type="number"
                min={15}
                max={240}
                aria-label={`Phase ${i + 1} minutes`}
                className={`${field} w-full`}
                value={phase.minutes}
                onChange={(e) => editPhase(i, { minutes: +e.target.value })}
              />
              <input
                aria-label={`Phase ${i + 1} role`}
                maxLength={60}
                className={`${field} w-full`}
                value={phase.role}
                onChange={(e) => editPhase(i, { role: e.target.value })}
              />
              <input
                aria-label={`Phase ${i + 1} BPM range`}
                maxLength={40}
                className={`${field} w-full`}
                value={phase.bpmRange}
                onChange={(e) => editPhase(i, { bpmRange: e.target.value })}
              />
              <input
                aria-label={`Phase ${i + 1} genres`}
                maxLength={160}
                className={`${field} w-full`}
                value={phase.genres}
                onChange={(e) => editPhase(i, { genres: e.target.value })}
              />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void saveArc()}
              disabled={arcSaving}
              className="console-btn console-btn-primary"
            >
              {arcSaving ? "SAVING…" : "SAVE NIGHT ARC"}
            </button>
            <button
              type="button"
              onClick={() => setArc(arcDefaults.map((phase) => ({ ...phase })))}
              className="console-btn console-btn-secondary"
            >
              RESET TO DEFAULT
            </button>
            {arcNotice && <span className="text-neon text-xs">{arcNotice}</span>}
          </div>
        </section>
      )}

      <form onSubmit={create} className="console-panel console-panel-body space-y-3">
          <div className="grid md:grid-cols-4 gap-3 items-end">
            <label className="text-xs text-muted space-y-1">
              <span className="flex items-center justify-between gap-2">
                <span>Event title</span>
                <span className={`tabular-nums ${form.title.length >= 50 ? "text-warn" : "text-muted"}`}>
                  {form.title.length}/50
                </span>
              </span>
              <input required maxLength={50} className={`${field} w-full`} placeholder="Event title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <select required className={field} value={form.venueId} onChange={(e) => pickVenue(e.target.value)}>
              <option value="">Pick a venue</option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.hasLocation ? "" : " (no location)"}
                </option>
              ))}
            </select>
            <input required type="datetime-local" className={field} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            <input required type="number" min={1} className={field} placeholder="Capacity" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: +e.target.value })} />
          </div>

          <div className="grid md:grid-cols-5 gap-3 items-end">
            <div className="text-xs text-muted space-y-1">
              <span>DJ fee / hour (R)</span>
              <div className="flex items-center gap-2">
                <input
                  required
                  type="number"
                  min={0}
                  aria-label="DJ fee per hour"
                  disabled={form.djFeePerHour === 0}
                  className={`${field} w-full disabled:opacity-50`}
                  value={form.djFeePerHour}
                  onChange={(e) => setForm({ ...form, djFeePerHour: +e.target.value })}
                />
                <label className="flex items-center gap-1 whitespace-nowrap text-[10px] uppercase tracking-widest text-muted">
                  <input
                    type="checkbox"
                    checked={form.djFeePerHour === 0}
                    onChange={(e) => setForm({ ...form, djFeePerHour: e.target.checked ? 0 : 500 })}
                  />
                  Free
                </label>
              </div>
            </div>
            <label className="text-xs text-muted space-y-1">
              <span>Timeslots</span>
              <input required type="number" min={1} max={12} className={`${field} w-full`} value={form.slotCount} onChange={(e) => setForm({ ...form, slotCount: +e.target.value })} />
            </label>
            <label className="text-xs text-muted space-y-1">
              <span>Slot length (min)</span>
              <input required type="number" min={30} max={480} step={15} className={`${field} w-full`} value={form.slotMinutes} onChange={(e) => setForm({ ...form, slotMinutes: +e.target.value })} />
            </label>
            <label className="text-xs text-muted space-y-1">
              <span>First slot starts</span>
              <input required type="time" className={`${field} w-full`} value={form.slotStart} onChange={(e) => setForm({ ...form, slotStart: e.target.value })} />
            </label>
            <label className="text-xs text-muted space-y-1">
              <span>Budget ceiling (R)</span>
              <input type="number" min={0} className={`${field} w-full`} value={form.budget} onChange={(e) => setForm({ ...form, budget: +e.target.value })} />
            </label>
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={form.doorEnabled}
                onChange={(e) =>
                  setForm({ ...form, doorEnabled: e.target.checked, doorFee: e.target.checked ? form.doorFee : 0 })
                }
              />
              Door staff needed for this night
            </label>
            {form.doorEnabled && (
              <label className="text-xs text-muted space-y-1">
                <span>Door fee (R) — comes out of the budget</span>
                <input
                  type="number"
                  min={0}
                  aria-label="Door fee"
                  className={`${field} w-40`}
                  value={form.doorFee}
                  onChange={(e) => setForm({ ...form, doorFee: +e.target.value })}
                />
              </label>
            )}
            {form.doorEnabled && (
              <p className="text-xs text-muted">
                The event goes to every door host once it is approved; they apply, you confirm.
              </p>
            )}
          </div>

          <p className="text-xs text-muted">
            {form.slotCount} × {form.slotMinutes} min from {form.slotStart} ·{" "}
            {form.djFeePerHour === 0 ? (
              <span className="text-neon">free gig — every slot pays R0 and DJs play unpaid</span>
            ) : (
              <>
                <span className="text-fg">R{planFee.toLocaleString()} per slot</span> · R{planTotal.toLocaleString()} DJs
                {planDoor > 0 && <> + R{planDoor.toLocaleString()} door</>} · R{planGrandTotal.toLocaleString()} total
                {form.budget > 0 && (planGrandTotal > form.budget
                  ? <span className="text-warn"> — plan is R{(planGrandTotal - form.budget).toLocaleString()} above the R{form.budget.toLocaleString()} budget; you can only confirm DJs and door hosts up to the budget</span>
                  : <span> of R{form.budget.toLocaleString()} budget</span>)}
              </>
            )}
          </p>

          {selectedVenue && (
            <p className="text-xs text-muted">
              {selectedVenue.name}
              {selectedVenue.address ? ` | ${selectedVenue.address}` : ""}
              {` | capacity ${selectedVenue.capacity}`}
            </p>
          )}
          {selectedVenue && !selectedVenue.hasLocation && (
            <p className="text-warn text-xs">
              {selectedVenue.name} has no coordinates yet. The event can still be created, but DJ route
              planning between gigs will be wrong until its manager sets the location in the venue portal.
            </p>
          )}
          {!venues.length && (
            <p className="text-warn text-xs">
              No venues exist yet. Add one in the Venue Portal first, then pick it here.
            </p>
          )}

          {venueIsMine && (
            <p className="text-neon text-xs">
              {selectedVenue.name} is yours, so the event is approved immediately: it goes on the front page and
              every DJ gets the call.
            </p>
          )}

          <button className="bg-neon text-bg font-black rounded-lg px-4 py-2 tracking-widest">
            {venueIsMine ? "CREATE & GO LIVE" : "CREATE (pending approval)"}
          </button>
        </form>

      <Panel flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-surface text-muted uppercase text-xs">
              <tr>
                <th className="text-left px-4 py-3">Event</th>
                <th className="text-left px-4 py-3">Venue</th>
                <th className="text-left px-4 py-3">Date</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Guests</th>
                <th className="text-left px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const fee = slotFee(e.djFeePerHour, e.slotMinutes ?? 60);
                const allocated = fee * (e.slotCount ?? 0);
                return (
                  <Fragment key={e.id}>
                    <tr
                      id={`event-${e.id}`}
                      className={`border-t border-line${e.status === "cancelled" ? " opacity-50" : ""}${focusId === e.id ? " bg-neon/10" : ""}`}
                    >
                      <td className="px-4 py-3">
                        <p className="font-bold">{e.title}</p>
                        {e.slotCount ? (
                          <p className="text-muted text-xs">
                            {e.slotCount} × {e.slotMinutes} min ·{" "}
                            {e.djFeePerHour > 0 ? `R${e.djFeePerHour.toLocaleString()}/h` : "Free gig"} ·{" "}
                            <span className="text-fg">{e.djFeePerHour > 0 ? `R${fee.toLocaleString()}/slot` : "R0/slot"}</span> · R{e.committed.toLocaleString()} committed
                            {e.budget > 0 ? ` of R${e.budget.toLocaleString()}` : ""}
                            {e.doorEnabled && (
                              <>
                                {" "}· door R{e.doorFee.toLocaleString()} ({e._count.doorBookings} app{e._count.doorBookings === 1 ? "" : "s"})
                              </>
                            )}
                            {e.budget > 0 && allocated + (e.doorEnabled ? e.doorFee : 0) > e.budget && (
                              <span className="text-warn"> · plan R{(allocated + (e.doorEnabled ? e.doorFee : 0) - e.budget).toLocaleString()} over budget · confirmations stop at R{e.budget.toLocaleString()}</span>
                            )}
                          </p>
                        ) : (
                          <p className="text-muted text-xs">No slots planned — DJs see the old day/evening/late-night call.</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted">{e.venue.name}</td>
                      <td className="px-4 py-3">{new Date(e.date).toLocaleDateString()}</td>
                      <td className="px-4 py-3"><span className={e.status === "approved" || e.status === "live" ? "text-neon" : "text-muted"}>{e.status}</span></td>
                      <td className="px-4 py-3">{e._count.guestLists}/{e.capacity}</td>
                      <td className="px-4 py-3 space-x-2">
                        {canEditEvents && (
                          <button onClick={() => (edit?.id === e.id ? setEdit(null) : openEdit(e))} className="text-fg underline text-xs">
                            {edit?.id === e.id ? "Close" : "Edit"}
                          </button>
                        )}
                        <button onClick={() => (slots.eventId === e.id ? setSlots(EMPTY_SLOTS) : openSlots(e))} className="text-fg underline text-xs">
                          {slots.eventId === e.id ? "Close" : "Slots & budget"}
                        </button>
                        <button onClick={() => toggleApplications(e)} className="text-fg underline text-xs">
                          {appsFor === e.id ? "Hide applications" : `Applications (${e._count.artistBookings})`}
                        </button>
                        {isAdmin && (e.status === "approved" || e.status === "live") && (
                          <button onClick={() => resendDjCall(e)} className="text-neon underline text-xs">Resend DJ call</button>
                        )}
                        <button onClick={async () => { await api.post(`/events/${e.id}/clone`); load(); }} className="text-neon underline text-xs">Clone</button>
                        <button onClick={() => repeatWeekly(e)} className="text-fg underline text-xs">Repeat weekly</button>
                        <DownloadButton path={`/events/${e.id}/guest-list.csv`} filename={`guestlist-${e.id}.csv`} label="Guest CSV" />
                        <DownloadButton path={`/events/${e.id}/spend.csv`} filename={`dj-spend-${e.id}.csv`} label="Spend CSV" />
                        {e.status === "cancelled" ? (
                          <button onClick={() => reopen(e)} className="text-fg underline text-xs">Reopen</button>
                        ) : (
                          <button onClick={() => cancel(e)} className="text-warn underline text-xs">Cancel</button>
                        )}
                        <button onClick={() => remove(e)} className="text-alert underline text-xs">Delete</button>
                      </td>
                    </tr>
                    {edit?.id === e.id && (
                      <tr className="border-t border-line bg-surface/60">
                        <td colSpan={6} className="px-4 py-3 space-y-3">
                          <p className="text-[10px] uppercase tracking-widest text-muted">Edit night</p>
                          <div className="grid md:grid-cols-4 gap-3">
                            <label className="text-xs text-muted space-y-1">
                              <span>Event title</span>
                              <input
                                required
                                maxLength={50}
                                className={`${field} w-full`}
                                value={edit.title}
                                onChange={(ev) => setEdit({ ...edit, title: ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Venue</span>
                              <select
                                className={`${field} w-full`}
                                value={edit.venueId}
                                onChange={(ev) => pickEditVenue(ev.target.value)}
                              >
                                {!venues.some((v) => v.id === edit.venueId) && (
                                  <option value={edit.venueId}>Current venue</option>
                                )}
                                {venues.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name} · cap {v.capacity}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Date & time</span>
                              <input
                                required
                                type="datetime-local"
                                className={`${field} w-full`}
                                value={edit.date}
                                onChange={(ev) => setEdit({ ...edit, date: ev.target.value })}
                              />
                            </label>
                            {isAdmin && (
                              <label className="text-xs text-muted space-y-1">
                                <span>Status</span>
                                <select
                                  className={`${field} w-full`}
                                  value={edit.status}
                                  onChange={(ev) => setEdit({ ...edit, status: ev.target.value })}
                                >
                                  {EVENT_STATUSES.map((s) => (
                                    <option key={s} value={s}>
                                      {s.replace(/_/g, " ")}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </div>
                          <label className="block text-xs text-muted space-y-1">
                            <span>Description</span>
                            <textarea
                              maxLength={4000}
                              rows={3}
                              className={`${field} w-full`}
                              value={edit.description}
                              onChange={(ev) => setEdit({ ...edit, description: ev.target.value })}
                            />
                          </label>
                          <div className="grid md:grid-cols-4 gap-3">
                            <label className="text-xs text-muted space-y-1">
                              <span>Capacity</span>
                              <input
                                required
                                type="number"
                                min={1}
                                className={`${field} w-full`}
                                value={edit.capacity}
                                onChange={(ev) => setEdit({ ...edit, capacity: +ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Revenue split, promoter %</span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                className={`${field} w-full`}
                                value={edit.revenueSplitPromoterPct}
                                onChange={(ev) => setEdit({ ...edit, revenueSplitPromoterPct: +ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>DJ fee / hour (0 = free gig)</span>
                              <input
                                type="number"
                                min={0}
                                className={`${field} w-full`}
                                value={edit.djFeePerHour}
                                onChange={(ev) => setEdit({ ...edit, djFeePerHour: +ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Budget</span>
                              <input
                                type="number"
                                min={0}
                                className={`${field} w-full`}
                                value={edit.budget}
                                onChange={(ev) => setEdit({ ...edit, budget: +ev.target.value })}
                              />
                            </label>
                          </div>
                          <div className="grid md:grid-cols-4 gap-3">
                            <label className="text-xs text-muted space-y-1">
                              <span>Dress code</span>
                              <input
                                maxLength={120}
                                className={`${field} w-full`}
                                value={edit.dressCode}
                                onChange={(ev) => setEdit({ ...edit, dressCode: ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Ticket link</span>
                              <input
                                maxLength={500}
                                className={`${field} w-full`}
                                value={edit.ticketUrl}
                                onChange={(ev) => setEdit({ ...edit, ticketUrl: ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1 md:col-span-2">
                              <span>Genres (comma-separated)</span>
                              <input
                                className={`${field} w-full`}
                                value={edit.genres}
                                onChange={(ev) => setEdit({ ...edit, genres: ev.target.value })}
                              />
                            </label>
                          </div>
                          <div className="grid md:grid-cols-4 gap-3">
                            <label className="text-xs text-muted space-y-1">
                              <span>Slots</span>
                              <input
                                type="number"
                                min={1}
                                max={12}
                                className={`${field} w-full`}
                                value={edit.slotCount}
                                onChange={(ev) => setEdit({ ...edit, slotCount: +ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Slot length, min</span>
                              <input
                                type="number"
                                min={30}
                                max={480}
                                className={`${field} w-full`}
                                value={edit.slotMinutes}
                                onChange={(ev) => setEdit({ ...edit, slotMinutes: +ev.target.value })}
                              />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>First set starts</span>
                              <input
                                type="time"
                                className={`${field} w-full`}
                                value={edit.slotStart}
                                onChange={(ev) => setEdit({ ...edit, slotStart: ev.target.value })}
                              />
                            </label>
                            <div className="text-xs text-muted space-y-1">
                              <span className="block">Door host</span>
                              <span className="flex items-center gap-2">
                                <label className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={edit.doorEnabled}
                                    onChange={(ev) => setEdit({ ...edit, doorEnabled: ev.target.checked })}
                                  />
                                  <span>Needed</span>
                                </label>
                                {edit.doorEnabled && (
                                  <input
                                    type="number"
                                    min={0}
                                    aria-label="Door host fee"
                                    placeholder="Fee"
                                    className={`${field} w-full`}
                                    value={edit.doorFee}
                                    onChange={(ev) => setEdit({ ...edit, doorFee: +ev.target.value })}
                                  />
                                )}
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <button
                              onClick={() => void saveEdit()}
                              disabled={savingEdit}
                              className="bg-neon text-bg font-black rounded-lg px-3 py-1 tracking-widest disabled:opacity-40"
                            >
                              {savingEdit ? "SAVING…" : "SAVE CHANGES"}
                            </button>
                            <button onClick={() => setEdit(null)} className="text-muted hover:text-neon">
                              CANCEL
                            </button>
                            <span className="text-muted">
                              Moving the night to another venue sends it back for approval. Slot changes are refused
                              once DJs have applied; ownership and the workspace stay fixed.
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {appsFor === e.id && (
                      <tr className="border-t border-line bg-surface/60">
                        <td colSpan={6} className="px-4 py-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-[10px] uppercase tracking-widest text-muted">
                              DJ applications — {e.title}
                            </p>
                            <Link href="/applications" className="text-neon underline text-xs">
                              Review in Applications
                            </Link>
                          </div>
                          {appsLoading && <p className="text-muted text-xs">Loading applications…</p>}
                          {appsError && <p className="text-alert text-xs">{appsError}</p>}
                          {!appsLoading && !appsError && !apps.length && (
                            <p className="text-muted text-xs">No DJ has applied for this night yet.</p>
                          )}
                          {apps.map((a) => {
                            // Confirming promises money: the budget is a ceiling, not a warning.
                            const overBudget =
                              a.event.budget > 0 && a.event.committed + a.performanceFee > a.event.budget;
                            return (
                              <div key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                <span className="font-bold">{a.artist.stageName}</span>
                                <span className="text-muted">{a.artist.user.name ?? a.artist.user.email}</span>
                                <span className="text-fg">{a.slot ?? "day / evening / late-night"}</span>
                                <span className="text-fg">R{a.performanceFee.toLocaleString()}</span>
                                <span className={APP_STATUS[a.status] ?? "text-muted"}>{a.status}</span>
                                <span className="text-muted">
                                  {a.appliedAt ? new Date(a.appliedAt).toLocaleDateString() : ""}
                                  {a.declineReason ? ` · ${a.declineReason}` : ""}
                                </span>
                                {a.status === "pending" && (
                                  <span className="flex items-center gap-2">
                                    <button
                                      onClick={() => decideApplication(e.id, a.id, true)}
                                      disabled={deciding === a.id || overBudget}
                                      title={
                                        overBudget
                                          ? "This confirmation would put the night over its budget — raise it on Events first"
                                          : undefined
                                      }
                                      className="bg-neon text-bg font-black rounded-lg px-2 py-0.5 tracking-widest disabled:opacity-40"
                                    >
                                      CONFIRM
                                    </button>
                                    <input
                                      value={reasons[a.id] ?? ""}
                                      onChange={(ev) => setReasons({ ...reasons, [a.id]: ev.target.value })}
                                      maxLength={500}
                                      placeholder="Reason (optional)"
                                      aria-label={`Reason for declining ${a.artist.stageName}`}
                                      className="bg-bg border border-line rounded-lg px-2 py-0.5 w-32"
                                    />
                                    <button
                                      onClick={() => decideApplication(e.id, a.id, false)}
                                      disabled={deciding === a.id}
                                      className="border border-red-500 text-alert rounded-lg px-2 py-0.5 font-bold disabled:opacity-40"
                                    >
                                      DECLINE
                                    </button>
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </td>
                      </tr>
                    )}
                    {slots.eventId === e.id && (
                      <tr className="border-t border-line bg-surface/60">
                        <td colSpan={6} className="px-4 py-3 space-y-2">
                          <div className="grid md:grid-cols-5 gap-2 items-end">
                            <div className="text-xs text-muted space-y-1">
                              <span>DJ fee / hour (R)</span>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  min={0}
                                  aria-label="DJ fee per hour"
                                  disabled={slots.djFeePerHour === 0}
                                  className={`${field} w-full disabled:opacity-50`}
                                  value={slots.djFeePerHour}
                                  onChange={(ev) => setSlots({ ...slots, djFeePerHour: +ev.target.value })}
                                />
                                <label className="flex items-center gap-1 whitespace-nowrap text-[10px] uppercase tracking-widest text-muted">
                                  <input
                                    type="checkbox"
                                    checked={slots.djFeePerHour === 0}
                                    onChange={(ev) => setSlots({ ...slots, djFeePerHour: ev.target.checked ? 0 : 500 })}
                                  />
                                  Free
                                </label>
                              </div>
                            </div>
                            <label className="text-xs text-muted space-y-1">
                              <span>Timeslots</span>
                              <input type="number" min={1} max={12} className={`${field} w-full`} value={slots.slotCount} onChange={(ev) => setSlots({ ...slots, slotCount: +ev.target.value })} />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Slot length (min)</span>
                              <input type="number" min={30} max={480} step={15} className={`${field} w-full`} value={slots.slotMinutes} onChange={(ev) => setSlots({ ...slots, slotMinutes: +ev.target.value })} />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>First slot starts</span>
                              <input type="time" className={`${field} w-full`} value={slots.slotStart} onChange={(ev) => setSlots({ ...slots, slotStart: ev.target.value })} />
                            </label>
                            <label className="text-xs text-muted space-y-1">
                              <span>Budget ceiling (R)</span>
                              <input type="number" min={0} className={`${field} w-full`} value={slots.budget} onChange={(ev) => setSlots({ ...slots, budget: +ev.target.value })} />
                            </label>
                          </div>
                          <p className="text-xs text-muted">
                            {slots.slotCount} × {slots.slotMinutes} min from {slots.slotStart} ·{" "}
                            {slots.djFeePerHour === 0 ? (
                              <span className="text-neon">free gig — every slot pays R0 and DJs play unpaid</span>
                            ) : (
                              <>
                                <span className="text-fg">R{editFee.toLocaleString()} per slot</span> · R{editTotal.toLocaleString()} total
                                {slots.budget > 0 && editTotal > slots.budget && (
                                  <span className="text-warn"> — plan over budget · you can only confirm DJs up to R{slots.budget.toLocaleString()}</span>
                                )}
                              </>
                            )}
                          </p>
                          <div className="space-y-1">
                            <p className="text-[10px] uppercase tracking-widest text-muted">Slot fees — a headline set can pay differently</p>
                            {e.slots.map((s) => {
                              const draft = slotDrafts[s.id] ?? s.fee;
                              return (
                                <div key={s.id} className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="text-muted w-40">
                                    {s.label}
                                    {s.role && (
                                      <span
                                        className="block text-[10px] text-muted"
                                        title={s.genres ?? undefined}
                                      >
                                        {s.role}
                                        {s.bpmRange ? ` · ${s.bpmRange}` : ""}
                                      </span>
                                    )}
                                  </span>
                                  <input
                                    type="number"
                                    min={1}
                                    aria-label={`Fee for ${s.label}`}
                                    className={`${field} w-24`}
                                    value={draft}
                                    onChange={(ev) => setSlotDrafts({ ...slotDrafts, [s.id]: +ev.target.value })}
                                  />
                                  <span className="text-muted">R{s.fee.toLocaleString()} now</span>
                                  {s.confirmed ? (
                                    <span className="text-muted">confirmed — fee locked</span>
                                  ) : (
                                    <button onClick={() => saveSlotFee(s.id, s.fee)} className="text-neon underline">SET FEE</button>
                                  )}
                                </div>
                              );
                            })}
                            {!e.slots.length && <p className="text-muted text-xs">No slots yet — save a plan above.</p>}
                          </div>
                          <div className="flex items-center gap-3 text-xs">
                            <button onClick={saveSlots} className="bg-neon text-bg font-black rounded-lg px-3 py-1 tracking-widest">SAVE PLAN</button>
                            <button onClick={() => setSlots(EMPTY_SLOTS)} className="text-muted hover:text-neon">CANCEL</button>
                            <span className="text-muted">
                              Re-planning replaces all slots and is refused once DJs have applied — the budget
                              alone can still be changed then.
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!events.length && (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">No events yet. Seed the demo data to see one.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </ConsolePage>
  );
}
