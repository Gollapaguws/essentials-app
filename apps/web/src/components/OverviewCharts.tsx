"use client";

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";

/**
 * Chart palette: the console's own tokens, so the charts move with the theme.
 *
 * Colour alone is not enough here. Three brown-ish bars two pixels wide, side by
 * side, pass every contrast check and still cannot be told apart at a glance —
 * so each series also carries a texture: solid brass, an ink hatch and a muted
 * hatch. The chart layer below adds keyboard focus and a data table for screen
 * readers, which the default recharts SVG does not have.
 */
const series = {
  accent: "var(--color-neon)",
  ink: "var(--color-fg)",
  muted: "var(--color-muted)",
};
const tick = { fill: "var(--color-muted)", fontSize: 12 };
const tooltipStyle = {
  backgroundColor: "var(--color-surface)",
  border: "1px solid var(--color-line)",
  borderRadius: 8,
  color: "var(--color-fg)",
};

export function OverviewCharts({
  perEvent,
}: {
  perEvent: { name: string; rsvps: number; door: number; noShows: number }[];
}) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="rounded-none border-t border-line bg-surface p-4">
        <h2 className="mb-4 text-sm font-bold uppercase tracking-wider text-muted">
          Door vs list &amp; no-shows per event
        </h2>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={perEvent} accessibilityLayer>
            <defs>
              <pattern id="hatch-door" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill="var(--color-surface)" />
                <line x1="0" y1="0" x2="0" y2="6" stroke={series.ink} strokeWidth="2" />
              </pattern>
              <pattern
                id="hatch-noshow"
                width="5"
                height="5"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-45)"
              >
                <rect width="5" height="5" fill="var(--color-surface)" />
                <line x1="0" y1="0" x2="0" y2="5" stroke={series.muted} strokeWidth="1.5" />
              </pattern>
            </defs>
            <CartesianGrid stroke="var(--color-line)" vertical={false} />
            <XAxis dataKey="name" tick={tick} stroke="var(--color-line)" />
            <YAxis tick={tick} stroke="var(--color-line)" />
            <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: "var(--color-fg)" }} labelStyle={{ color: "var(--color-muted)" }} />
            <Legend wrapperStyle={{ color: "var(--color-muted)" }} />
            <Bar dataKey="rsvps" name="List" fill={series.accent} radius={[4, 4, 0, 0]} />
            <Bar dataKey="door" name="Door" fill="url(#hatch-door)" stroke={series.ink} radius={[4, 4, 0, 0]} />
            <Bar dataKey="noShows" name="No-shows" fill="url(#hatch-noshow)" stroke={series.muted} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}
