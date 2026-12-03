"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { useResource } from "@/hooks/useResource";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";

interface Person {
  id: string;
  name: string | null;
  email: string;
  role: string;
  joinedAt: string;
}

interface Account {
  id: string;
  name: string | null;
  email: string;
}

interface VenueRow {
  id: string;
  name: string;
  address: string | null;
  capacity: number;
  manager: Account | null;
}

interface EventRow {
  id: string;
  title: string;
  date: string;
  status: string;
  venue: { name: string } | null;
  _count: { artistBookings: number; guestLists: number };
}

interface InvoiceRow {
  id: string;
  number: string;
  status: string;
  total: number;
  venue: { name: string } | null;
  artist: { stageName: string } | null;
}

interface WorkspaceDetail {
  organisation: { id: string; name: string; slug: string; kind: string };
  artists: Person[];
  doorStaff: Person[];
  managers: Account[];
  venues: VenueRow[];
  events: EventRow[];
  invoices: InvoiceRow[];
}

const rand = (value: number) => `R${value.toLocaleString()}`;
const empty = "Nothing here yet.";

function Panel({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section className="border border-line rounded-xl p-4 space-y-3">
      <p className="text-xs uppercase tracking-widest text-muted">
        {title} <span className="text-fg">({count})</span>
      </p>
      {children}
    </section>
  );
}

/** Admin: one workspace's whole book of business on a single screen. */
export default function WorkspaceDetail() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";
  const source = useResource<WorkspaceDetail>(
    isAdmin && id ? `/platform/organisations/${encodeURIComponent(id)}` : null,
  );
  const data = source.data;
  const [busyVenue, setBusyVenue] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const assignManager = async (venue: VenueRow, managerId: string) => {
    setBusyVenue(venue.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.patch<Pick<VenueRow, "id" | "name" | "manager">>(
        `/platform/organisations/${encodeURIComponent(id)}/venues/${encodeURIComponent(venue.id)}`,
        { managerId: managerId || null },
      );
      source.setData((prev) =>
        prev
          ? {
              ...prev,
              venues: prev.venues.map((row) =>
                row.id === updated.id ? { ...row, manager: updated.manager } : row,
              ),
            }
          : prev,
      );
      setNotice(
        updated.manager
          ? `${updated.name} is now managed by ${updated.manager.email}.`
          : `${updated.name} has no manager.`,
      );
    } catch (err) {
      setError(errorMessage(err) ?? "Could not change that venue's manager.");
    } finally {
      setBusyVenue(null);
    }
  };

  return (
    <>
      <TopNav />
      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black tracking-wide">
              {data?.organisation.name ?? "WORKSPACE"}
            </h1>
            {data && (
              <p className="text-muted text-xs mt-1">
                <span className="font-mono">{data.organisation.slug}</span> ·{" "}
                {data.organisation.kind}
              </p>
            )}
          </div>
          <Link href="/workspaces" className="text-neon text-xs underline">
            ← All workspaces
          </Link>
        </div>

        {!isAdmin && me && <p className="text-muted text-sm">Admins only.</p>}
        {source.loading && isAdmin && <p className="text-muted text-xs">Loading workspace…</p>}
        {source.error && (
          <p role="alert" className="text-alert text-sm">
            {source.error}
          </p>
        )}

        {notice && <p className="text-neon text-sm">{notice}</p>}
        {error && (
          <p role="alert" className="text-alert text-sm">
            {error}
          </p>
        )}

        {data && (
          <>
            <Panel title="Artists" count={data.artists.length}>
              {data.artists.length === 0 ? (
                <p className="text-muted text-xs">{empty}</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.artists.map((artist) => (
                    <li key={artist.id} className="py-2 flex flex-wrap justify-between gap-2">
                      <span className="font-bold">{artist.name ?? artist.email.split("@")[0]}</span>
                      <span className="text-muted text-xs">{artist.email}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Venues" count={data.venues.length}>
              {data.venues.length === 0 ? (
                <p className="text-muted text-xs">{empty}</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.venues.map((venue) => (
                    <li key={venue.id} className="py-2 flex flex-wrap justify-between gap-2">
                      <span>
                        <span className="font-bold">{venue.name}</span>
                        {venue.address && (
                          <span className="text-muted text-xs block">{venue.address}</span>
                        )}
                      </span>
                      <span className="text-right text-xs text-muted">
                        capacity {venue.capacity}
                        <select
                          className="mt-1 block bg-bg border border-line rounded-lg px-2 py-1 text-xs text-fg outline-none focus:border-neon"
                          aria-label={`Venue manager for ${venue.name}`}
                          value={venue.manager?.id ?? ""}
                          disabled={busyVenue === venue.id}
                          onChange={(e) => void assignManager(venue, e.target.value)}
                        >
                          <option value="">Unassigned</option>
                          {data.managers.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.name ?? account.email} ({account.email})
                            </option>
                          ))}
                          {venue.manager &&
                            !data.managers.some((account) => account.id === venue.manager?.id) && (
                              <option value={venue.manager.id}>{venue.manager.email}</option>
                            )}
                        </select>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Door staff" count={data.doorStaff.length}>
              {data.doorStaff.length === 0 ? (
                <p className="text-muted text-xs">{empty}</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.doorStaff.map((person) => (
                    <li key={person.id} className="py-2 flex flex-wrap justify-between gap-2">
                      <span className="font-bold">{person.name ?? person.email.split("@")[0]}</span>
                      <span className="text-muted text-xs">{person.email}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Events" count={data.events.length}>
              {data.events.length === 0 ? (
                <p className="text-muted text-xs">{empty}</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.events.map((event) => (
                    <li key={event.id} className="py-2 space-y-1">
                      <div className="flex flex-wrap justify-between gap-2">
                        <Link href={`/events?event=${event.id}`} className="font-bold hover:text-neon">
                          {event.title}
                        </Link>
                        <span className="text-muted text-xs">
                          {new Date(event.date).toLocaleDateString()} · {event.status}
                        </span>
                      </div>
                      <p className="text-muted text-xs">
                        {event.venue?.name ?? "No venue"} ·{" "}
                        {event._count.artistBookings} booking
                        {event._count.artistBookings === 1 ? "" : "s"} ·{" "}
                        {event._count.guestLists} guest
                        {event._count.guestLists === 1 ? "" : "s"}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Invoices" count={data.invoices.length}>
              {data.invoices.length === 0 ? (
                <p className="text-muted text-xs">{empty}</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {data.invoices.map((invoice) => (
                    <li key={invoice.id} className="py-2 flex flex-wrap justify-between gap-2">
                      <span>
                        <span className="font-mono text-xs">{invoice.number}</span>
                        <span className="text-muted text-xs block">
                          {invoice.artist?.stageName ?? "Unknown artist"} ·{" "}
                          {invoice.venue?.name ?? "No venue"}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block">{rand(invoice.total)}</span>
                        <span className="text-muted text-xs">{invoice.status}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </>
        )}
      </main>
    </>
  );
}
