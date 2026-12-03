import { useEffect, useState, useCallback } from "react";
import { FlatList, Text, Pressable, StyleSheet, RefreshControl, View } from "react-native";
import { router } from "expo-router";
import { colors, type } from "../../theme";
import { api, type EventSummary } from "@essentials/api-client";

/** Events feed: upcoming SONUS events across venues, live headcount. */
export default function EventsFeed() {
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setEvents(await api.get<EventSummary[]>("/events"));
      setError(null);
    } catch {
      setError("Couldn't load events. Pull to retry.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <FlatList
      data={events}
      keyExtractor={(e) => e.id}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={colors.neon} />}
      ListHeaderComponent={
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <Text style={[type.display, { color: colors.neon }]}>UPCOMING</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/budgets")}
            style={s.budgetButton}
          >
            <Text style={s.budgetText}>BUDGETS</Text>
          </Pressable>
        </View>
      }
      ListEmptyComponent={<Text style={{ color: colors.muted }}>{error ?? "No upcoming events yet."}</Text>}
      renderItem={({ item }) => (
        <Pressable style={s.card} onPress={() => router.push(`/event/${item.id}`)}>
          <Text style={[type.title, { color: colors.text }]}>{item.title}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>{item.venue.name} · {new Date(item.date).toDateString()}</Text>
          <Text style={{ color: colors.neon, fontWeight: "800", marginTop: 8 }}>{item.going}/{item.capacity} GOING</Text>
        </Pressable>
      )}
    />
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 16 },
  budgetButton: {
    borderColor: colors.neon,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  budgetText: { color: colors.neon, fontWeight: "800", fontSize: 11, letterSpacing: 1 },
});
