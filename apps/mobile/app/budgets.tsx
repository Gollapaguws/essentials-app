import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api, ApiError, type BudgetOverview } from "@essentials/api-client";
import { colors, type } from "../theme";
import { formatRand, formatRemaining } from "../lib/money";
import { budgetState, slotFillLabel } from "../lib/budget";

/**
 * Every upcoming night's ceiling and spend in one place.
 * Mirrors the dashboard's budget table; the numbers are the API's, never summed
 * client-side beyond the totals the API already returned.
 */
export default function Budgets() {
  const [overview, setOverview] = useState<BudgetOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setOverview(await api.get<BudgetOverview>("/events/budgets"));
    } catch (err) {
      // A guest or DJ has no budget view; say so instead of showing an empty list.
      setError(
        err instanceof ApiError && err.status === 403
          ? "Budgets are for promoters, venue managers and admins."
          : "Couldn't load budgets. Pull to retry.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.neon} />
      </View>
    );
  }

  const nights = overview?.nights ?? [];

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={s.wrap}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor={colors.neon}
        />
      }
    >
      <Text style={[type.display, { color: colors.neon, fontSize: 28 }]}>BUDGETS</Text>
      <Text style={s.meta}>Money promised and room left across every upcoming night.</Text>

      {error && (
        <View style={s.errorBox} accessibilityRole="alert">
          <Text style={{ color: colors.danger }}>{error}</Text>
          <Pressable onPress={load} accessibilityRole="button" style={s.retry}>
            <Text style={s.retryText}>RETRY</Text>
          </Pressable>
        </View>
      )}

      {overview && (
        <View style={s.card}>
          <Text style={s.cardTitle}>ALL NIGHTS</Text>
          <View style={s.spread}>
            <Text style={s.figure}>{formatRand(overview.totals.committed)}</Text>
            <Text style={[s.meta, { flexShrink: 1, textAlign: "right" }]}>
              committed of {formatRand(overview.totals.budget)}
            </Text>
          </View>
          <Text style={s.meta}>
            {formatRemaining(overview.totals.remaining)} across {overview.totals.nights} night
            {overview.totals.nights === 1 ? "" : "s"}
          </Text>
          {(overview.totals.overBudgetNights > 0 || overview.totals.unbudgetedNights > 0) && (
            <Text style={[s.meta, overview.totals.overBudgetNights > 0 && { color: colors.danger }]}>
              {overview.totals.overBudgetNights > 0
                ? `${overview.totals.overBudgetNights} over budget`
                : ""}
              {overview.totals.overBudgetNights > 0 && overview.totals.unbudgetedNights > 0 ? " · " : ""}
              {overview.totals.unbudgetedNights > 0
                ? `${overview.totals.unbudgetedNights} with no ceiling`
                : ""}
            </Text>
          )}
        </View>
      )}

      {!error && !nights.length && (
        <Text style={s.meta}>No upcoming nights with a budget yet.</Text>
      )}

      {nights.map((night) => {
        const state = budgetState(night);
        return (
          <View key={night.id} style={s.card}>
            <View style={s.spread}>
              <Text style={s.title} numberOfLines={2}>
                {night.title}
              </Text>
              <Text style={[s.badge, state.over && { color: colors.danger }]}>{state.label}</Text>
            </View>
            <Text style={s.meta}>
              {night.venue} · {new Date(night.date).toDateString()}
            </Text>
            <View style={s.spread}>
              <Text style={s.money}>{formatRand(night.committed)} committed</Text>
              <Text style={[s.money, state.over && { color: colors.danger }]}>
                {night.remaining == null
                  ? "no ceiling"
                  : night.overBudget
                    ? `${formatRand(Math.abs(night.remaining))} over`
                    : `${formatRand(night.remaining)} left`}
              </Text>
            </View>
            <Text style={s.meta}>
              {night.budget > 0 ? `${formatRand(night.budget)} budget` : "No ceiling set"} ·{" "}
              {slotFillLabel(night)}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center" },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 16, gap: 6 },
  cardTitle: { color: colors.neon, fontWeight: "800", letterSpacing: 1, fontSize: 12, marginBottom: 2 },
  title: { color: colors.text, fontWeight: "800", flexShrink: 1, fontSize: 15 },
  meta: { color: colors.muted, fontSize: 12 },
  figure: { color: colors.text, fontWeight: "900", fontSize: 22 },
  money: { color: colors.text, fontWeight: "700", fontSize: 13 },
  spread: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  badge: { color: colors.neon, fontWeight: "800", fontSize: 10, letterSpacing: 1, textTransform: "uppercase" },
  errorBox: { borderColor: colors.danger, borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  retry: { alignSelf: "flex-start", borderColor: colors.neon, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  retryText: { color: colors.neon, fontWeight: "800", fontSize: 12 },
});
