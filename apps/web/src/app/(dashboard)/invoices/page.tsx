"use client";

import { useState } from "react";
import { api } from "@essentials/api-client";
import { useAuth } from "@/components/AuthProvider";
import { useResource } from "@/hooks/useResource";
import { errorMessage } from "@/lib/errors";
import { ConsolePage } from "@/components/console/ConsolePage";
import { PageHeader } from "@/components/console/PageHeader";
import { Panel } from "@/components/console/Panel";
import { Badge, bookingTone } from "@/components/console/Badge";
import { DownloadButton } from "@/components/DownloadButton";
import { Stat } from "@/components/Stat";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "";

type InvoiceKind = "artist" | "door";

interface ReceivedInvoice {
  id: string;
  kind: InvoiceKind;
  eventId: string | null;
  number: string;
  status: string;
  total: number;
  from: string;
  fromEmail: string;
  /** The promoter the night belongs to: the default recipient for its invoices. */
  promoterEmail: string | null;
  payerEmail: string | null;
  venue: string | null;
  eventTitle: string | null;
  eventDate: string | null;
  sortAt: string | null;
  items: Array<{ label: string; amount: number }>;
}

/** Every invoice sent for one night, with the totals of that night's statement. */
interface EventStatement {
  key: string;
  eventId: string | null;
  title: string;
  date: string | null;
  venue: string | null;
  invoices: ReceivedInvoice[];
}

const rand = (v: number) => `R${v.toLocaleString()}`;

const emailPath = (inv: ReceivedInvoice) =>
  inv.kind === "artist" ? `/invoices/${inv.id}/email` : `/door-gigs/invoices/${inv.id}/email`;

const paidPath = (inv: ReceivedInvoice) =>
  inv.kind === "artist" ? `/invoices/${inv.id}/paid` : `/door-gigs/invoices/${inv.id}/paid`;

const printUrl = (inv: ReceivedInvoice) =>
  `${API_URL}/${inv.kind === "artist" ? "invoices" : "door-gigs/invoices"}/${inv.id}/print`;

const eventParam = (statement: EventStatement) =>
  statement.eventId ? `eventId=${encodeURIComponent(statement.eventId)}` : "";

const statementFilename = (statement: EventStatement) => {
  const slug = statement.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `statement-${slug || "night"}-${new Date().toISOString().slice(0, 10)}.csv`;
};

/** Rows arrive newest night first, so the groups keep that order too. */
function groupByEvent(rows: ReceivedInvoice[]): EventStatement[] {
  const groups = new Map<string, EventStatement>();
  for (const row of rows) {
    const key = row.eventId ?? `unassigned:${row.eventTitle ?? ""}:${row.eventDate ?? ""}`;
    const group = groups.get(key);
    if (group) {
      group.invoices.push(row);
      continue;
    }
    groups.set(key, {
      key,
      eventId: row.eventId,
      title: row.eventTitle ?? "Night",
      date: row.eventDate,
      venue: row.venue,
      invoices: [row],
    });
  }
  return [...groups.values()];
}

/**
 * The promoter's invoices, one statement per event. Each night has its own
 * header, invoice lines and totals, and is emailed, downloaded or printed as
 * its own document. Individual invoices can also be sent on or printed.
 */
export default function Invoices() {
  const { me } = useAuth();
  const { data, error, loading, reload } = useResource<ReceivedInvoice[]>("/invoices/received");
  const invoices = data ?? [];
  const statements = groupByEvent(invoices);

  const invoiced = invoices.reduce((sum, inv) => sum + inv.total, 0);
  const paid = invoices.filter((inv) => inv.status === "paid").reduce((sum, inv) => sum + inv.total, 0);
  const outstanding = invoiced - paid;

  return (
    <ConsolePage size="xl">
      <PageHeader
        eyebrow="Night ops / Money"
        title="INVOICES"
        description="One statement per event listing the DJ and door invoices for that night. Check the lines, email a statement to the promoter or your bookkeeping, or print it for the file."
        actions={<Badge tone="info">{invoices.length} invoices · {statements.length} statements</Badge>}
      />

      {error && (
        <p role="alert" className="text-alert text-sm">
          {error}
        </p>
      )}
      {loading && <p className="text-muted text-xs">Loading invoices…</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="Invoiced" value={rand(invoiced)} />
        <Stat label="Paid" value={rand(paid)} />
        <Stat label="Outstanding" value={rand(outstanding)} />
      </div>

      {statements.map((statement) => (
        <StatementBlock
          key={statement.key}
          statement={statement}
          email={statement.invoices[0]?.promoterEmail ?? me?.user.email ?? ""}
          onChanged={reload}
        />
      ))}

      {data && !invoices.length && (
        <Panel flush>
          <p className="px-5 py-10 text-center text-sm text-muted">
            No invoices yet. A DJ or door host can invoice the venue once you have marked their gig
            or shift as worked.
          </p>
        </Panel>
      )}
    </ConsolePage>
  );
}

function StatementBlock({
  statement,
  email,
  onChanged,
}: {
  statement: EventStatement;
  email: string;
  onChanged: () => void;
}) {
  const { invoices } = statement;

  // Per-invoice actions.
  const [emailFor, setEmailFor] = useState<string | null>(null);
  const [emailTo, setEmailTo] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [marking, setMarking] = useState<string | null>(null);

  // This night's statement actions.
  const [statementEmailOpen, setStatementEmailOpen] = useState(false);
  const [statementTo, setStatementTo] = useState("");
  const [statementSending, setStatementSending] = useState(false);
  const [statementSent, setStatementSent] = useState<string | null>(null);
  const [statementError, setStatementError] = useState<string | null>(null);

  const invoiced = invoices.reduce((sum, inv) => sum + inv.total, 0);
  const paid = invoices.filter((inv) => inv.status === "paid").reduce((sum, inv) => sum + inv.total, 0);
  const outstanding = invoiced - paid;
  const date = statement.date ? new Date(statement.date).toLocaleDateString() : "—";

  const setRowError = (id: string, message: string | null) =>
    setRowErrors((all) => {
      const next = { ...all };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  const openEmail = (inv: ReceivedInvoice) => {
    setEmailFor(inv.id);
    setEmailTo(inv.promoterEmail ?? inv.payerEmail ?? "");
    setRowError(inv.id, null);
  };

  const openStatementEmail = () => {
    setStatementEmailOpen(true);
    setStatementTo(email);
    setStatementError(null);
  };

  const sendStatement = async () => {
    if (!statement.eventId) return;
    setStatementSending(true);
    setStatementError(null);
    try {
      const result = await api.post<{ to: string }>("/invoices/statement/email", {
        to: statementTo.trim() || undefined,
        eventId: statement.eventId,
      });
      setStatementSent(result.to);
      setStatementEmailOpen(false);
    } catch (err) {
      setStatementError(errorMessage(err));
    } finally {
      setStatementSending(false);
    }
  };

  const send = async (inv: ReceivedInvoice) => {
    setSending(inv.id);
    setRowError(inv.id, null);
    try {
      const result = await api.post<{ to: string }>(emailPath(inv), {
        to: emailTo.trim() || undefined,
      });
      setSentTo((all) => ({ ...all, [inv.id]: result.to }));
      setEmailFor(null);
    } catch (err) {
      setRowError(inv.id, errorMessage(err));
    } finally {
      setSending(null);
    }
  };

  const markPaid = async (inv: ReceivedInvoice) => {
    if (!window.confirm(`Mark invoice ${inv.number} as paid?`)) return;
    setMarking(inv.id);
    setRowError(inv.id, null);
    try {
      await api.post(paidPath(inv));
      onChanged();
    } catch (err) {
      setRowError(inv.id, errorMessage(err));
    } finally {
      setMarking(null);
    }
  };

  const param = eventParam(statement);

  return (
    <Panel flush>
      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="console-kicker">Statement of invoices</p>
            <h2 className="text-lg font-black tracking-wide text-fg">{statement.title}</h2>
            <p className="text-xs text-muted">
              {date}
              {statement.venue ? ` · ${statement.venue}` : ""} · {email || "Promoter"} · prepared{" "}
              {new Date().toLocaleDateString()}
            </p>
          </div>
          <div className="text-right text-xs text-muted">
            <p>
              Invoiced <span className="text-fg tabular-nums">{rand(invoiced)}</span>
            </p>
            <p>
              Paid <span className="text-neon tabular-nums">{rand(paid)}</span> · Outstanding{" "}
              <span className={outstanding > 0 ? "text-warn tabular-nums" : "text-muted tabular-nums"}>
                {rand(outstanding)}
              </span>
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {statement.eventId ? (
            <>
              <button
                type="button"
                onClick={openStatementEmail}
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-fg hover:border-neon/40 hover:text-neon"
              >
                EMAIL STATEMENT
              </button>
              <DownloadButton
                path={`/invoices/statement.csv?${param}`}
                filename={statementFilename(statement)}
                label="DOWNLOAD"
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-fg hover:border-neon/40 hover:text-neon"
              />
              <a
                href={`${API_URL}/invoices/statement/print?${param}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg bg-neon px-3 py-1.5 text-xs font-black text-bg"
              >
                PRINT STATEMENT
              </a>
            </>
          ) : (
            <span className="text-xs text-muted">
              These invoices have no event attached, so there is no statement to print — email or
              print them one by one below.
            </span>
          )}
          {statementSent && <span className="text-xs text-neon">Statement sent to {statementSent}.</span>}
        </div>

        {statementEmailOpen && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              sendStatement();
            }}
            className="mt-3 flex flex-wrap items-center gap-2"
          >
            <label className="text-xs uppercase tracking-widest text-muted">
              Email this statement to
            </label>
            <input
              type="email"
              required
              value={statementTo}
              onChange={(event) => setStatementTo(event.target.value)}
              placeholder="you@example.com"
              className="min-w-[260px] rounded-lg border border-line bg-bg px-3 py-1.5 text-sm text-fg"
            />
            <button
              type="submit"
              disabled={statementSending}
              className="rounded-lg bg-neon px-3 py-1.5 text-xs font-black text-bg disabled:opacity-50"
            >
              {statementSending ? "SENDING…" : "SEND"}
            </button>
            <button
              type="button"
              onClick={() => setStatementEmailOpen(false)}
              className="rounded-lg border border-line px-3 py-1.5 text-xs text-muted hover:text-fg"
            >
              CANCEL
            </button>
            <span className="text-xs text-muted">Defaults to the promoter.</span>
            {statementError && <span className="text-xs text-alert">{statementError}</span>}
          </form>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-surface text-muted uppercase text-xs">
            <tr>
              <th className="text-left px-4 py-3">Date</th>
              <th className="text-left px-4 py-3">Invoice</th>
              <th className="text-left px-4 py-3">From</th>
              <th className="text-left px-4 py-3">Lines</th>
              <th className="text-right px-4 py-3">Amount</th>
              <th className="text-right px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <InvoiceRows
                key={`${inv.kind}:${inv.id}`}
                invoice={inv}
                emailOpen={emailFor === inv.id}
                emailTo={emailTo}
                sending={sending === inv.id}
                sentTo={sentTo[inv.id]}
                marking={marking === inv.id}
                rowError={rowErrors[inv.id] ?? null}
                onEmailTo={setEmailTo}
                onOpenEmail={() => openEmail(inv)}
                onCancelEmail={() => setEmailFor(null)}
                onSend={() => send(inv)}
                onMarkPaid={() => markPaid(inv)}
              />
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line bg-surface/60">
              <td colSpan={4} className="px-4 py-3 text-right text-xs uppercase tracking-widest text-muted">
                Statement total
              </td>
              <td className="px-4 py-3 text-right font-black tabular-nums text-neon">{rand(invoiced)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Panel>
  );
}

function InvoiceRows({
  invoice,
  emailOpen,
  emailTo,
  sending,
  sentTo,
  marking,
  rowError,
  onEmailTo,
  onOpenEmail,
  onCancelEmail,
  onSend,
  onMarkPaid,
}: {
  invoice: ReceivedInvoice;
  emailOpen: boolean;
  emailTo: string;
  sending: boolean;
  sentTo?: string;
  marking: boolean;
  rowError: string | null;
  onEmailTo: (value: string) => void;
  onOpenEmail: () => void;
  onCancelEmail: () => void;
  onSend: () => void;
  onMarkPaid: () => void;
}) {
  const date = invoice.eventDate ? new Date(invoice.eventDate).toLocaleDateString() : "—";

  return (
    <>
      <tr className="border-t border-line align-top">
        <td className="px-4 py-3 whitespace-nowrap text-muted">{date}</td>
        <td className="px-4 py-3 whitespace-nowrap">
          <span className="font-mono text-xs">{invoice.number}</span>
          <span className="ml-2">
            <Badge tone={invoice.kind === "artist" ? "info" : "neutral"}>
              {invoice.kind === "artist" ? "DJ" : "DOOR"}
            </Badge>
          </span>
        </td>
        <td className="px-4 py-3">
          <p className="font-bold">{invoice.from}</p>
          <p className="text-xs text-muted">{invoice.fromEmail}</p>
        </td>
        <td className="px-4 py-3">
          <span className="inline-block">
            <Badge tone={bookingTone(invoice.status)}>{invoice.status}</Badge>
          </span>
        </td>
        <td className="px-4 py-3 text-right font-bold tabular-nums">{rand(invoice.total)}</td>
        <td className="px-4 py-3 text-right whitespace-nowrap">
          <div className="flex flex-wrap justify-end gap-2">
            {invoice.status !== "paid" && (
              <button
                type="button"
                onClick={onMarkPaid}
                disabled={marking}
                className="rounded-lg border border-neon/40 px-2.5 py-1 text-xs font-bold text-neon hover:border-neon disabled:opacity-50"
              >
                {marking ? "MARKING…" : "MARK PAID"}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenEmail}
              className="rounded-lg border border-line px-2.5 py-1 text-xs text-fg hover:border-neon/40 hover:text-neon"
            >
              EMAIL
            </button>
            <a
              href={printUrl(invoice)}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-line px-2.5 py-1 text-xs text-fg hover:border-neon/40 hover:text-neon"
            >
              PRINT
            </a>
          </div>
          {sentTo && <p className="mt-1 text-[10px] text-neon">Sent to {sentTo}</p>}
          {rowError && <p className="mt-1 text-[10px] text-alert">{rowError}</p>}
        </td>
      </tr>

      {invoice.items.map((item, index) => (
        <tr key={`${invoice.kind}:${invoice.id}:item:${index}`} className="text-xs text-muted">
          <td />
          <td />
          <td />
          <td className="px-4 pb-2">{item.label}</td>
          <td className="px-4 pb-2 text-right tabular-nums">{rand(item.amount)}</td>
          <td />
        </tr>
      ))}

      {emailOpen && (
        <tr className="border-t border-line/60 bg-surface/40">
          <td colSpan={6} className="px-4 py-3">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onSend();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <label className="text-xs uppercase tracking-widest text-muted">
                Email invoice to
              </label>
              <input
                type="email"
                required
                value={emailTo}
                onChange={(event) => onEmailTo(event.target.value)}
                placeholder="promoter@example.com"
                className="min-w-[240px] rounded-lg border border-line bg-bg px-3 py-1.5 text-sm text-fg"
              />
              <button
                type="submit"
                disabled={sending}
                className="rounded-lg bg-neon px-3 py-1.5 text-xs font-black text-bg disabled:opacity-50"
              >
                {sending ? "SENDING…" : "SEND"}
              </button>
              <button
                type="button"
                onClick={onCancelEmail}
                className="rounded-lg border border-line px-3 py-1.5 text-xs text-muted hover:text-fg"
              >
                CANCEL
              </button>
              {!invoice.promoterEmail && (
                <span className="text-xs text-muted">
                  No promoter email on this night — type one.
                </span>
              )}
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
