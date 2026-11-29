/**
 * Shown while a dashboard route's bundle loads. Each page still shows its own
 * "Loading…" for its data; this covers the gap before the page exists at all.
 */
export default function DashboardLoading() {
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-8" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <div className="h-2 w-24 console-skeleton" />
        <div className="h-6 w-64 console-skeleton" />
      </div>
      <div className="h-40 rounded-xl border border-line console-skeleton" />
      <div className="h-40 rounded-xl border border-line console-skeleton" />
      <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted">Loading…</p>
    </main>
  );
}
