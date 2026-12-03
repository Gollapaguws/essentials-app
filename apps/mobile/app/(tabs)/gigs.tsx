import { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { api, ApiError, type OpenGigEvent } from "@essentials/api-client";
import { feeContext, formatRand, formatSlotFee, minutesBetween } from "../../lib/money";
import { paper, type } from "../../theme";

interface Gig {
  id: string;
  slot: string | null;
  status: string;
  startAt: string;
  performanceFee: number;
  event: { title: string; date: string; venue?: { name: string } };
  invoice?: { id: string; number: string; status: string } | null;
}

interface Earnings {
  totals: { earned: number; invoiced: number; paid: number; outstanding: number; gigs: number };
}

const statusColor = (status: string) =>
  status === "confirmed" || status === "completed" || status === "paid"
    ? paper.ok
    : status === "pending" || status === "sent"
      ? paper.warn
      : paper.muted;

/**
 * DJ tab: open slots to apply for, the gigs already agreed, and the money those
 * gigs have earned. Promoters see the Staff tab instead; admins see both.
 */
export default function Gigs() {
  const [gigs, setGigs] = useState<Gig[]>([]);
  const [open, setOpen] = useState<OpenGigEvent[]>([]);
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  // One slot's pay detail at a time, so a long night stays scannable.
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [gigsRes, openRes, earnRes] = await Promise.allSettled([
      api.get<Gig[]>("/artists/gigs"),
      api.get<OpenGigEvent[]>("/artists/gig-calendar"),
      api.get<Earnings>("/artists/earnings"),
    ]);

    if (gigsRes.status === "fulfilled") setGigs(gigsRes.value);
    if (openRes.status === "fulfilled") setOpen(openRes.value);
    if (earnRes.status === "fulfilled") setEarnings(earnRes.value);

    const failed = [gigsRes, openRes, earnRes].find((r) => r.status === "rejected");
    if (failed && failed.status === "rejected") {
      const err = failed.reason;
      setError(
        err instanceof ApiError && err.status === 400
          ? "Create your DJ profile in the dashboard first — this tab needs one."
          : "Couldn't load your gigs. Pull to retry.",
      );
    } else {
      setError(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // This screen is paper while the rest of the app is dark, so the status bar
  // icons have to flip with it.
  useFocusEffect(
    useCallback(() => {
      StatusBar.setStyle("dark", true);
      return () => StatusBar.setStyle("light", true);
    }, []),
  );

  const apply = async (slotId: string) => {
    setApplying(slotId);
    setError(null);
    setNotice(null);
    try {
      await api.post("/artists/gig-calendar/apply", { slotId });
      setNotice("Application sent — the promoter will confirm.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply for that slot.");
    } finally {
      setApplying(null);
    }
  };

  const upcoming = gigs.filter((g) => g.status !== "cancelled");

  return (
    <ScrollView
      style={{ backgroundColor: paper.bg }}
      contentContainerStyle={s.wrap}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={paper.neon}
        />
      }
    >
      <Text style={[type.display, { color: paper.neon }]}>GIGS</Text>
      {notice && <Text style={{ color: paper.ok }}>{notice}</Text>}
      {error && <Text style={{ color: paper.alert }}>{error}</Text>}

      <View style={s.card}>
        <Text style={s.cardTitle}>MONEY</Text>
        <View style={s.row}>
          <Stat label="EARNED" value={formatRand(earnings?.totals.earned ?? 0)} />
          <Stat label="INVOICED" value={formatRand(earnings?.totals.invoiced ?? 0)} />
          <Stat label="PAID" value={formatRand(earnings?.totals.paid ?? 0)} />
          <Stat label="STILL OWED" value={formatRand(earnings?.totals.outstanding ?? 0)} />
        </View>
        <Text style={s.hint}>
          Only a gig the promoter confirms you played is billable — invoice it from the dashboard.
        </Text>
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>OPEN SLOTS</Text>
        {open.map((event) => (
          <View key={event.id} style={s.block}>
            <Text style={s.eventTitle}>{event.title}</Text>
            <Text style={s.meta}>
              {event.venue.name} · {new Date(event.date).toDateString()}
            </Text>
            <View style={s.slots}>
              {event.slots.map((slot) => {
                const detail = expanded === slot.id;
                const minutes = minutesBetween(slot.startsAt, slot.endsAt);
                return (
                  <Pressable
                    key={slot.id}
                    onPress={() => setExpanded(detail ? null : slot.id)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: detail }}
                    accessibilityLabel={`${slot.label}, ${formatSlotFee(slot.fee)}${slot.role ? `, ${slot.role}` : ""}`}
                    style={[s.slot, slot.taken ? s.slotTaken : null, detail ? s.slotOpen : null]}
                  >
                    <View style={s.spread}>
                      <Text style={[s.slotText, slot.taken && { color: paper.muted, textDecorationLine: "line-through" }]}>
                        {slot.label}
                      </Text>
                      <Text style={[s.slotFee, slot.taken && { color: paper.muted }]}>
                        {formatSlotFee(slot.fee)}
                      </Text>
                    </View>
                    {slot.role ? (
                      <Text style={[s.slotRole, slot.taken && { color: paper.muted }]}>
                        {slot.role}
                        {slot.bpmRange ? ` · ${slot.bpmRange} BPM` : ""}
                      </Text>
                    ) : null}

                    {detail && (
                      <View style={s.slotDetail}>
                        {slot.genres ? <Text style={s.meta}>{slot.genres}</Text> : null}
                        <Text style={s.meta}>{feeContext(slot.fee, minutes)}</Text>
                        {slot.applicants > 0 && !slot.taken ? (
                          <Text style={s.meta}>{slot.applicants} applied</Text>
                        ) : null}
                        {slot.taken ? (
                          <Text style={[s.meta, { color: paper.muted }]}>
                            Taken — this slot is filled.
                          </Text>
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            disabled={applying === slot.id}
                            onPress={() => apply(slot.id)}
                            style={[s.apply, applying === slot.id && s.slotBusy]}
                          >
                            <Text style={s.applyText}>
                              {applying === slot.id ? "SENDING…" : "APPLY FOR THIS SLOT"}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
        {!open.length && <Text style={s.empty}>No open nights right now — you'll get a DJ call.</Text>}
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>MY GIGS</Text>
        {upcoming.map((gig) => (
          <View key={gig.id} style={s.block}>
            <View style={s.spread}>
              <Text style={s.eventTitle}>{gig.event.title}</Text>
              <Text style={[s.status, { color: statusColor(gig.status) }]}>{gig.status}</Text>
            </View>
            <Text style={s.meta}>
              {gig.slot ?? "slot TBA"} · {new Date(gig.startAt).toDateString()}
              {gig.event.venue?.name ? ` · ${gig.event.venue.name}` : ""}
            </Text>
            <View style={s.spread}>
              <Text style={s.fee}>{formatRand(gig.performanceFee)}</Text>
              <Text style={[s.meta, { color: statusColor(gig.invoice?.status ?? "none") }]}>
                {gig.invoice
                  ? `${gig.invoice.number} · ${gig.invoice.status}`
                  : gig.status === "completed"
                    ? "ready to invoice"
                    : "not invoiced"}
              </Text>
            </View>
          </View>
        ))}
        {!upcoming.length && <Text style={s.empty}>No gigs yet. Apply for an open slot above.</Text>}
      </View>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ minWidth: "45%" }}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12, paddingBottom: 40 },
  card: {
    backgroundColor: paper.surface,
    borderColor: paper.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  cardTitle: { color: paper.neon, fontWeight: "800", letterSpacing: 1, fontSize: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  block: { borderTopWidth: 1, borderTopColor: paper.border, paddingTop: 10, gap: 4 },
  spread: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  eventTitle: { color: paper.text, fontWeight: "700", flexShrink: 1 },
  meta: { color: paper.muted, fontSize: 12 },
  hint: { color: paper.muted, fontSize: 11 },
  slots: { gap: 8, marginTop: 4 },
  slot: {
    borderWidth: 1,
    borderColor: paper.neon,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
    minHeight: 44,
    justifyContent: "center",
  },
  slotTaken: { borderColor: paper.border },
  slotOpen: { borderColor: paper.neon, backgroundColor: paper.bg },
  slotBusy: { opacity: 0.5 },
  slotText: { color: paper.text, fontWeight: "700", fontSize: 13 },
  slotRole: { color: paper.muted, fontSize: 11 },
  slotFee: { color: paper.neon, fontWeight: "800", fontSize: 12 },
  slotDetail: { gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: paper.border },
  apply: {
    marginTop: 4,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: paper.neon,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  applyText: { color: paper.surface, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  status: { fontSize: 11, fontWeight: "800", textTransform: "uppercase" },
  fee: { color: paper.text, fontWeight: "800" },
  empty: { color: paper.muted, fontSize: 12 },
  statValue: { color: paper.text, fontWeight: "800", fontSize: 18 },
  statLabel: { color: paper.muted, fontSize: 10, letterSpacing: 1 },
});
