/**
 * Shown while a dashboard route's bundle loads. Each page still shows its own
 * "Loading…" for its data; this covers the gap before the page exists at all.
 *
 * The bars are `.console-skeleton` rather than a bare `bg-line` pulse: at 1.29:1
 * against the page a static hairline block reads as an empty panel or an
 * unstyled page, so the motion is what carries the meaning.
 */
export default function DashboardLoading() {
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-8" aria-busy="true" aria-live="polite">
      <div className="space-y-2">
        <div className="console-skeleton h-2 w-24" />
        <div className="console-skeleton h-6 w-64" />
      </div>
      <div className="console-skeleton h-40 rounded-xl border border-line" />
      <div className="console-skeleton h-40 rounded-xl border border-line" />
      <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted">Loading…</p>
    </main>
  );
}
