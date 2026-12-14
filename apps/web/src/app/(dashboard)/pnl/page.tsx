"use client";

import { useEffect, useState } from "react";
import { api } from "@essentials/api-client";
import { Stat } from "@/components/Stat";
import { useResource } from "@/hooks/useResource";
import { errorMessage } from "@/lib/errors";
import { ConsolePage } from "@/components/console/ConsolePage";
import { PageHeader } from "@/components/console/PageHeader";
import { Panel } from "@/components/console/Panel";
import { Badge } from "@/components/console/Badge";
import { EmptyState } from "@/components/console/EmptyState";
import Link from "next/link";
import { helpHref } from "@/lib/help";

interface PnlSummary {
  totalTicketsSold: number;
  totalAllocated: number;
  capacityFillPct: number;
  grossTicketSales: number;
  venueCut: number;
  promoterGross: number;
  artistFees: number;
  doorFees: number;
  venueFixedFee: number;
  otherExpenses: number;
  totalCosts: number;
  netProfit: number;
  avgTicketPrice: number;
  netYieldPerTicket: number;
  breakEvenTickets: number;
  marginPct: number;
  comps: number;
}

interface NightRow {
  id: string;
  title: string;
  date: string;
  status: string;
  capacity: number;
  venue: { name: string };
  summary: PnlSummary;
}

interface Tier {
  id: string;
  name: string;
  price: number;
  allocatedQty: number;
  soldQty: number;
  sortOrder: number;
}

interface Expense {
  id: string;
  category: string;
  label: string;
  amount: number;
  paid: boolean;
}

interface ChecklistRow {
  id: string;
  phase: ChecklistPhase;
  task: string;
  completed: boolean;
  sortOrder: number;
}

interface LineupRow {
  id: string;
  label: string;
  role: string | null;
  startsAt: string;
  endsAt: string;
  fee: number;
  artist: string | null;
  status: string;
  confirmed: boolean;
}

interface PnlDetail {
  event: {
    id: string;
    title: string;
    date: string;
    status: string;
    capacity: number;
    venue: { id: string; name: string };
    promoterSplitPct: number;
    venueFixedFee: number;
  };
  tiers: Tier[];
  expenses: Expense[];
  checklist: ChecklistRow[];
  lineup: LineupRow[];
  summary: PnlSummary;
}

type ChecklistPhase = "venue_and_tech" | "lineup_and_ticketing" | "night_of_execution";

const PHASES: { key: ChecklistPhase; label: string }[] = [
  { key: "venue_and_tech", label: "Venue & tech" },
  { key: "lineup_and_ticketing", label: "Lineup & ticketing" },
  { key: "night_of_execution", label: "Night of execution" },
];

const EXPENSE_CATEGORIES = [
  "Marketing & Ads",
  "Photo/Video",
  "Hospitality",
  "Transport",
  "Print & Flyers",
  "Other",
];

const rand = (value: number) => `R${Math.round(value).toLocaleString("en-ZA")}`;

/** Net profit keeps its sign in front of the rand, not inside the digits. */
const signedRand = (value: number) => (value < 0 ? `-${rand(Math.abs(value))}` : rand(value));

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" });

const inputClass = "bg-bg border border-line rounded-lg px-3 py-2 text-sm text-fg";
const buttonClass = "bg-neon text-bg font-black rounded-lg px-3 py-2 text-xs tracking-widest";

export default function NightPnl() {
  const overview = useResource<NightRow[]>("/events/pnl/overview");
  const nights = overview.data ?? [];
  const [eventId, setEventId] = useState("");
  const [tab, setTab] = useState<"pnl" | "lineup" | "checklist">("pnl");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const detail = useResource<PnlDetail>(eventId ? `/events/${eventId}/pnl` : null);
  const data = eventId ? detail.data : null;

  // Default to the next night still to run; otherwise the most recent one.
  useEffect(() => {
    if (eventId || !nights.length) return;
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = [...nights]
      .filter((night) => night.date.slice(0, 10) >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    setEventId((upcoming ?? nights[0]).id);
  }, [nights, eventId]);

  // Terms drafts follow the selected night, and any save.
  const [split, setSplit] = useState(0);
  const [fixedFee, setFixedFee] = useState(0);
  const [capacity, setCapacity] = useState(1);
  useEffect(() => {
    if (!data) return;
    setSplit(data.event.promoterSplitPct);
    setFixedFee(data.event.venueFixedFee);
    setCapacity(data.event.capacity);
  }, [data]);

  const [tierForm, setTierForm] = useState({ name: "", price: 100, allocatedQty: 50 });
  const [expenseForm, setExpenseForm] = useState({
    category: EXPENSE_CATEGORIES[0],
    label: "",
    amount: 0,
  });
  const [taskForm, setTaskForm] = useState<{ phase: ChecklistPhase; task: string }>({
    phase: "venue_and_tech",
    task: "",
  });

  /** Every mutation answers with the whole night, so the screen never guesses. */
  const run = async (work: () => Promise<PnlDetail>) => {
    setError(null);
    setBusy(true);
    try {
      detail.setData(await work());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const loadError = error ?? overview.error ?? detail.error;
  const summary = data?.summary;

  const tabButton = (key: typeof tab, label: string, count?: number) => (
    <button
      key={key}
      type="button"
      onClick={() => setTab(key)}
      aria-pressed={tab === key}
      className={`rounded-lg px-3 py-2 text-xs font-bold uppercase tracking-widest transition ${
        tab === key
          ? "bg-neon text-bg"
          : "border border-line bg-surface text-muted hover:text-fg"
      }`}
    >
      {label}
      {count !== undefined ? ` (${count})` : ""}
    </button>
  );

  return (
    <ConsolePage size="xl">
      <PageHeader
        eyebrow="Night ops / Money"
        title="NIGHT P&L"
        description="What the door took, what the venue keeps, what the night cost and what is left — per night, with the ticket bands, expenses and prep it is built from."
        actions={
          <label className="flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted">
            Night
            <select
              className={inputClass}
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              disabled={!nights.length}
            >
              {nights.map((night) => (
                <option key={night.id} value={night.id}>
                  {night.title} · {shortDate(night.date)}
                </option>
              ))}
            </select>
          </label>
        }
      />

      {loadError && (
        <p role="alert" className="text-sm text-alert">
          {loadError}
        </p>
      )}

      {!overview.loading && !nights.length ? (
        <EmptyState
          title="No nights to price yet"
          description="A P&L is built from an event, so create one first — then its ticket bands, costs and checklist live here."
          action={
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
              <Link href="/events" className="text-neon underline">
                Create a night on Events
              </Link>
              <Link href={helpHref("promoter", "After the night")} className="text-muted underline hover:text-neon">
                How the money adds up
              </Link>
            </div>
          }
        />
      ) : null}

      {data && summary && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone="info">{data.event.venue.name}</Badge>
            <Badge tone="neutral">{shortDate(data.event.date)}</Badge>
            <Badge tone={data.event.status === "cancelled" ? "danger" : "success"}>
              {data.event.status.replaceAll("_", " ")}
            </Badge>
            {busy && <span className="text-xs text-muted">Saving…</span>}
          </div>

          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Gross ticket sales" value={rand(summary.grossTicketSales)} />
            <Stat
              label={`Promoter share (${data.event.promoterSplitPct}%)`}
              value={rand(summary.promoterGross)}
            />
            <Stat label="Total costs" value={rand(summary.totalCosts)} />
            <Stat
              label={`Net profit · BE ${summary.breakEvenTickets} tix`}
              value={signedRand(summary.netProfit)}
            />
          </section>

          <div className="flex flex-wrap gap-2">
            {tabButton("pnl", "P&L & door split")}
            {tabButton("lineup", "Lineup & comps", summary.comps)}
            {tabButton("checklist", "Promo & ops", data.checklist.length)}
          </div>

          {tab === "pnl" && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-6">
                <Panel
                  title="Venue door split"
                  description="The venue's share of gross ticket sales comes out of the promoter's half; the flat charge is a cost on top of it."
                >
                  <div className="space-y-4">
                    <div>
                      <label className="flex items-center justify-between text-sm text-muted">
                        <span>Promoter keeps</span>
                        <span className="font-mono text-fg">{split}%</span>
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={split}
                        onChange={(e) => setSplit(Number(e.target.value))}
                        className="mt-2 w-full accent-[var(--neon,#7d5f10)]"
                        aria-label="Promoter share of gross ticket sales"
                      />
                      <p className="mt-1 text-xs text-muted">
                        Venue takes {100 - split}% → {rand(summary.venueCut)} on tonight&apos;s sales.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs uppercase tracking-widest text-muted">
                        Fixed venue / sound fee
                        <input
                          type="number"
                          min={0}
                          className={`${inputClass} mt-1 w-full`}
                          value={fixedFee}
                          onChange={(e) => setFixedFee(Number(e.target.value))}
                        />
                      </label>
                      <label className="text-xs uppercase tracking-widest text-muted">
                        Capacity
                        <input
                          type="number"
                          min={1}
                          className={`${inputClass} mt-1 w-full`}
                          value={capacity}
                          onChange={(e) => setCapacity(Number(e.target.value))}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      className={buttonClass}
                      onClick={() =>
                        run(() =>
                          api.patch<PnlDetail>(`/events/${data.event.id}/pnl/terms`, {
                            promoterSplitPct: split,
                            venueFixedFee: fixedFee,
                            capacity,
                          }),
                        )
                      }
                    >
                      SAVE TERMS
                    </button>
                  </div>
                </Panel>

                <Panel
                  title="Costs"
                  description="DJ and door fees come from confirmed bookings; everything else is entered here."
                >
                  <dl className="space-y-2 text-sm">
                    {[
                      ["DJ fees", summary.artistFees],
                      ["Door host", summary.doorFees],
                      ["Venue fixed fee", summary.venueFixedFee],
                      ["Other expenses", summary.otherExpenses],
                    ].map(([label, value]) => (
                      <div key={String(label)} className="flex justify-between gap-4">
                        <dt className="text-muted">{label}</dt>
                        <dd className="font-mono tabular-nums">{rand(Number(value))}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between gap-4 border-t border-line pt-2 font-bold">
                      <dt>Total costs</dt>
                      <dd className="font-mono tabular-nums">{rand(summary.totalCosts)}</dd>
                    </div>
                    <div className="flex justify-between gap-4 text-muted">
                      <dt>Break-even at {rand(summary.avgTicketPrice)} avg ticket</dt>
                      <dd className="font-mono tabular-nums">{summary.breakEvenTickets} tickets</dd>
                    </div>
                  </dl>
                </Panel>
              </div>

              <div className="space-y-6">
                <Panel title="Ticket bands" description="Price, allocation and what has actually sold.">
                  <div className="space-y-2">
                    {data.tiers.map((tier) => (
                      <div
                        key={`${tier.id}-${tier.soldQty}-${tier.price}-${tier.allocatedQty}`}
                        className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2"
                      >
                        <span className="min-w-24 flex-1 text-sm font-bold">{tier.name}</span>
                        <label className="text-[10px] uppercase tracking-widest text-muted">
                          Price
                          <input
                            type="number"
                            min={0}
                            defaultValue={tier.price}
                            className={`${inputClass} mt-1 w-20`}
                            onBlur={(e) =>
                              Number(e.target.value) !== tier.price &&
                              run(() =>
                                api.patch<PnlDetail>(
                                  `/events/${data.event.id}/pnl/tickets/${tier.id}`,
                                  { price: Number(e.target.value) },
                                ),
                              )
                            }
                          />
                        </label>
                        <label className="text-[10px] uppercase tracking-widest text-muted">
                          Alloc.
                          <input
                            type="number"
                            min={0}
                            defaultValue={tier.allocatedQty}
                            className={`${inputClass} mt-1 w-20`}
                            onBlur={(e) =>
                              Number(e.target.value) !== tier.allocatedQty &&
                              run(() =>
                                api.patch<PnlDetail>(
                                  `/events/${data.event.id}/pnl/tickets/${tier.id}`,
                                  { allocatedQty: Number(e.target.value) },
                                ),
                              )
                            }
                          />
                        </label>
                        <label className="text-[10px] uppercase tracking-widest text-muted">
                          Sold
                          <input
                            type="number"
                            min={0}
                            defaultValue={tier.soldQty}
                            className={`${inputClass} mt-1 w-20`}
                            onBlur={(e) =>
                              Number(e.target.value) !== tier.soldQty &&
                              run(() =>
                                api.patch<PnlDetail>(
                                  `/events/${data.event.id}/pnl/tickets/${tier.id}`,
                                  { soldQty: Number(e.target.value) },
                                ),
                              )
                            }
                          />
                        </label>
                        <button
                          type="button"
                          aria-label={`Remove ${tier.name}`}
                          className="rounded-lg border border-line px-2 py-1.5 text-xs text-muted hover:text-alert"
                          onClick={() =>
                            run(() =>
                              api.del<PnlDetail>(
                                `/events/${data.event.id}/pnl/tickets/${tier.id}`,
                              ),
                            )
                          }
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    {!data.tiers.length && (
                      <p className="text-xs text-muted">No ticket bands yet — add the first one below.</p>
                    )}
                  </div>

                  <form
                    className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(async () => {
                        const next = await api.post<PnlDetail>(
                          `/events/${data.event.id}/pnl/tickets`,
                          tierForm,
                        );
                        setTierForm({ name: "", price: 100, allocatedQty: 50 });
                        return next;
                      });
                    }}
                  >
                    <label className="flex-1 text-[10px] uppercase tracking-widest text-muted">
                      New band
                      <input
                        required
                        className={`${inputClass} mt-1 w-full`}
                        placeholder="Early bird"
                        value={tierForm.name}
                        onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })}
                      />
                    </label>
                    <label className="text-[10px] uppercase tracking-widest text-muted">
                      Price
                      <input
                        type="number"
                        min={0}
                        className={`${inputClass} mt-1 w-24`}
                        value={tierForm.price}
                        onChange={(e) => setTierForm({ ...tierForm, price: Number(e.target.value) })}
                      />
                    </label>
                    <label className="text-[10px] uppercase tracking-widest text-muted">
                      Alloc.
                      <input
                        type="number"
                        min={0}
                        className={`${inputClass} mt-1 w-24`}
                        value={tierForm.allocatedQty}
                        onChange={(e) =>
                          setTierForm({ ...tierForm, allocatedQty: Number(e.target.value) })
                        }
                      />
                    </label>
                    <button type="submit" disabled={busy} className={buttonClass}>
                      ADD
                    </button>
                  </form>
                </Panel>

                <Panel title="Expenses" description="Ads, photography, hospitality and the rest.">
                  <ul className="space-y-2">
                    {data.expenses.map((expense) => (
                      <li
                        key={expense.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-bold">{expense.label}</span>
                          <span className="ml-2 text-xs text-muted">{expense.category}</span>
                        </span>
                        <span className="flex items-center gap-3">
                          <span className="font-mono tabular-nums">{rand(expense.amount)}</span>
                          <label className="flex items-center gap-1 text-xs text-muted">
                            <input
                              type="checkbox"
                              checked={expense.paid}
                              onChange={(e) =>
                                run(() =>
                                  api.patch<PnlDetail>(
                                    `/events/${data.event.id}/pnl/expenses/${expense.id}`,
                                    { paid: e.target.checked },
                                  ),
                                )
                              }
                            />
                            paid
                          </label>
                          <button
                            type="button"
                            aria-label={`Remove ${expense.label}`}
                            className="text-xs text-muted hover:text-alert"
                            onClick={() =>
                              run(() =>
                                api.del<PnlDetail>(
                                  `/events/${data.event.id}/pnl/expenses/${expense.id}`,
                                ),
                              )
                            }
                          >
                            ✕
                          </button>
                        </span>
                      </li>
                    ))}
                    {!data.expenses.length && (
                      <li className="text-xs text-muted">No expenses recorded yet.</li>
                    )}
                  </ul>

                  <form
                    className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(async () => {
                        const next = await api.post<PnlDetail>(
                          `/events/${data.event.id}/pnl/expenses`,
                          expenseForm,
                        );
                        setExpenseForm({ ...expenseForm, label: "", amount: 0 });
                        return next;
                      });
                    }}
                  >
                    <label className="text-[10px] uppercase tracking-widest text-muted">
                      Category
                      <select
                        className={`${inputClass} mt-1`}
                        value={expenseForm.category}
                        onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}
                      >
                        {EXPENSE_CATEGORIES.map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex-1 text-[10px] uppercase tracking-widest text-muted">
                      What
                      <input
                        required
                        className={`${inputClass} mt-1 w-full`}
                        placeholder="Instagram ads"
                        value={expenseForm.label}
                        onChange={(e) => setExpenseForm({ ...expenseForm, label: e.target.value })}
                      />
                    </label>
                    <label className="text-[10px] uppercase tracking-widest text-muted">
                      Amount
                      <input
                        type="number"
                        min={0}
                        className={`${inputClass} mt-1 w-24`}
                        value={expenseForm.amount}
                        onChange={(e) => setExpenseForm({ ...expenseForm, amount: Number(e.target.value) })}
                      />
                    </label>
                    <button type="submit" disabled={busy} className={buttonClass}>
                      ADD
                    </button>
                  </form>
                </Panel>
              </div>
            </div>
          )}

          {tab === "lineup" && (
            <Panel
              title="Lineup & comps"
              description="Each bookable slot on the night, who holds it and what it pays. Fees and bookings are agreed on DJ Applications; this view is the money side."
            >
              <div className="mb-4 flex flex-wrap gap-3 text-xs text-muted">
                <span>{summary.comps} comps on the guest list</span>
                <span>·</span>
                <span>{rand(summary.artistFees)} in confirmed DJ fees</span>
              </div>
              <ul className="space-y-2">
                {data.lineup.map((slot) => (
                  <li
                    key={slot.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3"
                  >
                    <div>
                      <p className="font-mono text-xs text-muted">
                        {slot.label}
                        {slot.role ? ` · ${slot.role}` : ""}
                      </p>
                      <p className="text-sm font-bold">{slot.artist ?? "Open slot"}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm tabular-nums">{rand(slot.fee)}</span>
                      <Badge
                        tone={
                          slot.status === "open"
                            ? "neutral"
                            : slot.confirmed
                              ? "success"
                              : "warning"
                        }
                      >
                        {slot.status}
                      </Badge>
                    </div>
                  </li>
                ))}
                {!data.lineup.length && (
                  <li className="text-xs text-muted">
                    This night has no slots planned. Plan them on the Events screen.
                  </li>
                )}
              </ul>
            </Panel>
          )}

          {tab === "checklist" && (
            <div className="space-y-6">
              <Panel title="Add a task" description="Grouped by when it has to happen.">
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () => {
                      const next = await api.post<PnlDetail>(
                        `/events/${data.event.id}/pnl/checklist`,
                        taskForm,
                      );
                      setTaskForm({ ...taskForm, task: "" });
                      return next;
                    });
                  }}
                >
                  <label className="text-[10px] uppercase tracking-widest text-muted">
                    Phase
                    <select
                      className={`${inputClass} mt-1`}
                      value={taskForm.phase}
                      onChange={(e) =>
                        setTaskForm({ ...taskForm, phase: e.target.value as ChecklistPhase })
                      }
                    >
                      {PHASES.map((phase) => (
                        <option key={phase.key} value={phase.key}>
                          {phase.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex-1 text-[10px] uppercase tracking-widest text-muted">
                    Task
                    <input
                      required
                      className={`${inputClass} mt-1 w-full`}
                      placeholder="Confirm sound engineer"
                      value={taskForm.task}
                      onChange={(e) => setTaskForm({ ...taskForm, task: e.target.value })}
                    />
                  </label>
                  <button type="submit" disabled={busy} className={buttonClass}>
                    ADD
                  </button>
                </form>
              </Panel>

              {PHASES.map((phase) => {
                const items = data.checklist.filter((item) => item.phase === phase.key);
                return (
                  <Panel key={phase.key} title={phase.label}>
                    <ul className="space-y-2">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-3 rounded-lg border border-line p-3"
                        >
                          <label className="flex min-w-0 items-center gap-3 text-sm">
                            <input
                              type="checkbox"
                              checked={item.completed}
                              onChange={(e) =>
                                run(() =>
                                  api.patch<PnlDetail>(
                                    `/events/${data.event.id}/pnl/checklist/${item.id}`,
                                    { completed: e.target.checked },
                                  ),
                                )
                              }
                            />
                            <span className={item.completed ? "text-muted line-through" : ""}>
                              {item.task}
                            </span>
                          </label>
                          <button
                            type="button"
                            aria-label={`Remove ${item.task}`}
                            className="text-xs text-muted hover:text-alert"
                            onClick={() =>
                              run(() =>
                                api.del<PnlDetail>(
                                  `/events/${data.event.id}/pnl/checklist/${item.id}`,
                                ),
                              )
                            }
                          >
                            ✕
                          </button>
                        </li>
                      ))}
                      {!items.length && <li className="text-xs text-muted">Nothing here yet.</li>}
                    </ul>
                  </Panel>
                );
              })}
            </div>
          )}
        </>
      )}

      {detail.loading && eventId && <p className="text-sm text-muted">Loading the night…</p>}
    </ConsolePage>
  );
}
