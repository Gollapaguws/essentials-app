import { useEffect, useState } from "react";
import { ScrollView, Text, TextInput, View, Pressable, StyleSheet, Linking, Platform } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { colors, type } from "../../theme";
import { api, type EventSummary, type RsvpResult } from "@essentials/api-client";

/** Native maps when the platform has one, Google Maps in the browser otherwise. */
function mapsUrl(name: string, lat: number, lng: number) {
  const label = encodeURIComponent(name);
  if (Platform.OS === "ios") return `maps://?q=${label}&ll=${lat},${lng}`;
  if (Platform.OS === "android") return `geo:${lat},${lng}?q=${lat},${lng}(${label})`;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

/** `GET /events/:id`: the feed summary plus the guest's own RSVP and full venue. */
interface EventDetailResponse extends EventSummary {
  status?: string;
  myRsvp?: { status: string };
  /** False for staff and DJs, who can read the event but cannot RSVP. */
  canRsvp?: boolean;
  venue: EventSummary["venue"] & { address?: string | null };
}

interface ChatMessage {
  id: string;
  body: string;
  createdAt: string;
  isIcebreaker: boolean;
  mine: boolean;
  author: { id: string; name: string; avatar?: string | null };
}

/** Event detail: venue + map link, lineup, capacity, live headcount, RSVP + waitlist. */
export default function EventDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [event, setEvent] = useState<EventDetailResponse | null>(null);
  const [rsvpState, setRsvpState] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The night's chat. Null means the caller is not in the room (403) or it is loading.
  const [chat, setChat] = useState<ChatMessage[] | null>(null);
  const [chatDraft, setChatDraft] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);
  // Only the promoter who runs the night (or an admin) may re-plan it.
  const [role, setRole] = useState<string | null>(null);

  const load = async () => {
    try {
      const detail = await api.get<EventDetailResponse>(`/events/${id}`);
      setEvent(detail);
      // Clear the previous event's RSVP when this one has none, or the door-pass
      // button follows you from the last event you opened.
      setRsvpState(detail.myRsvp?.status ?? null);
    } catch { setError("Couldn't load this event."); }
  };

  const loadChat = async () => {
    try {
      const room = await api.get<{ messages: ChatMessage[] }>(`/events/${id}/chat`);
      setChat(room.messages);
    } catch {
      // Not on the list: the room is not theirs to read, and no box is shown.
      setChat(null);
    }
  };

  const sendChat = async () => {
    const body = chatDraft.trim();
    if (!body) return;
    setSendingChat(true);
    setChatError(null);
    try {
      const saved = await api.post<ChatMessage>(`/events/${id}/chat`, { body });
      setChat((prev) => [...(prev ?? []), saved]);
      setChatDraft("");
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Could not send that message.");
    } finally {
      setSendingChat(false);
    }
  };
  useEffect(() => {
    setEvent(null);
    setRsvpState(null);
    setError(null);
    setChat(null);
    setChatDraft("");
    setChatError(null);
    load();
    loadChat();
    api
      .get<{ user: { role: string | null } }>("/auth/me")
      .then((me) => setRole(me.user.role))
      .catch(() => setRole(null));
  }, [id]);

  const rsvp = async () => {
    try {
      const res = await api.post<RsvpResult>(`/events/${id}/rsvp`);
      setRsvpState(res.status);
      load();
    } catch { setError("RSVP failed - maybe you're already on the list."); }
  };

  const venue = event?.venue;
  // 0,0 is the "never geocoded" sentinel the venue portal and route planner use.
  const hasLocation = typeof venue?.lat === "number" && typeof venue?.lng === "number" && (venue.lat !== 0 || venue.lng !== 0);

  const openMap = async () => {
    if (!venue || !hasLocation) return;
    const fallback = `https://www.google.com/maps/search/?api=1&query=${venue.lat},${venue.lng}`;
    try {
      await Linking.openURL(mapsUrl(venue.name, venue.lat, venue.lng));
    } catch {
      await Linking.openURL(fallback).catch(() => setError("Could not open a map on this device."));
    }
  };

  if (!event || !venue) return <View style={s.wrap}><Text style={{ color: colors.muted }}>{error ?? "Loading…"}</Text></View>;

  const canRsvp = event.canRsvp !== false;

  return (
    <ScrollView style={s.wrap} contentContainerStyle={{ paddingBottom: 120 }}>
      <Text style={[type.display, { color: colors.neon }]}>{event.title}</Text>
      <Text style={{ color: colors.muted, marginTop: 6 }}>{venue.name}{" \u00b7 "}{new Date(event.date).toDateString()}</Text>

      <View style={s.venueCard}>
        <Text style={s.venueLabel}>VENUE</Text>
        <Text style={{ color: colors.text, marginTop: 4 }}>{venue.address || "Address not set yet."}</Text>
        {hasLocation ? (
          <Pressable style={s.mapButton} onPress={openMap}>
            <Text style={s.mapButtonText}>OPEN IN MAPS</Text>
          </Pressable>
        ) : (
          <Text style={{ color: colors.muted, marginTop: 10, fontSize: 12 }}>Location coming soon.</Text>
        )}
      </View>

      {(role === "promoter" || role === "admin") && (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(`/event/${id}/slots`)}
          style={[s.button, { marginTop: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.neon }]}
        >
          <Text style={[s.buttonText, { color: colors.neon }]}>SLOTS &amp; BUDGET</Text>
        </Pressable>
      )}

      <Text style={{ color: colors.text, marginTop: 16, fontWeight: "800", fontSize: 18 }}>{event.going}/{event.capacity} GOING</Text>
      {event.description && <Text style={{ color: colors.text, marginTop: 12 }}>{event.description}</Text>}
      <Text style={[s.section, { color: colors.muted }]}>LINEUP</Text>
      {(event.lineup ?? []).map((l, i) => (
        <View key={i} style={s.lineupRow}>
          <Text style={{ color: colors.text, fontWeight: "700" }}>{l.artistName}</Text>
          <Text style={{ color: colors.neon }}>{l.slot}</Text>
        </View>
      ))}
      {event.dressCode && <><Text style={[s.section, { color: colors.muted }]}>DRESS CODE</Text><Text style={{ color: colors.text }}>{event.dressCode}</Text></>}

      {chat && (
        <View style={{ marginTop: 24 }}>
          <Text style={[s.section, { color: colors.muted }]}>NIGHT CHAT</Text>
          <View style={s.chatBox}>
            {chat.slice(-20).map((m) => (
              <View key={m.id} style={m.mine ? s.chatMine : s.chatTheirs}>
                <Text style={[s.chatAuthor, m.isIcebreaker && { color: colors.neon }]}>
                  {m.isIcebreaker ? "ICEBREAKER · " : ""}
                  {m.mine ? "You" : m.author.name}
                </Text>
                <Text style={{ color: colors.text }}>{m.body}</Text>
              </View>
            ))}
            {!chat.length && (
              <Text style={{ color: colors.muted, fontSize: 12 }}>No messages yet — say hello.</Text>
            )}
          </View>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
            <TextInput
              value={chatDraft}
              onChangeText={setChatDraft}
              placeholder="Message the room"
              placeholderTextColor={colors.muted}
              maxLength={500}
              style={s.chatInput}
            />
            <Pressable
              onPress={sendChat}
              disabled={sendingChat || !chatDraft.trim()}
              style={[s.sendButton, (!chatDraft.trim() || sendingChat) && { opacity: 0.5 }]}
            >
              <Text style={s.sendText}>{sendingChat ? "…" : "SEND"}</Text>
            </Pressable>
          </View>
          {chatError && <Text style={{ color: colors.danger, marginTop: 8 }}>{chatError}</Text>}
        </View>
      )}

      {canRsvp && (
        <View style={{ marginTop: 24 }}>
          {!rsvpState ? (
            <Pressable style={[s.button]} onPress={rsvp}>
              <Text style={s.buttonText}>RSVP</Text>
            </Pressable>
          ) : (
            <Pressable style={[s.button, rsvpState === "waitlisted" && { backgroundColor: colors.border }]} onPress={() => router.push(`/event/${id}/pass`)} disabled={rsvpState === "waitlisted"}>
              <Text style={s.buttonText}>{rsvpState === "waitlisted" ? "WAITLISTED" : "DOOR PASS"}</Text>
            </Pressable>
          )}
        </View>
      )}
      {error && <Text style={{ color: colors.danger, marginTop: 12 }}>{error}</Text>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg, padding: 20 },
  section: { marginTop: 20, marginBottom: 6, fontWeight: "800", letterSpacing: 1, fontSize: 12 },
  venueCard: { marginTop: 16, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  venueLabel: { color: colors.muted, fontWeight: "800", letterSpacing: 1, fontSize: 12 },
  mapButton: { marginTop: 12, borderWidth: 1, borderColor: colors.neon, borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  mapButtonText: { color: colors.neon, fontWeight: "900", letterSpacing: 2, fontSize: 12 },
  lineupRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  button: { backgroundColor: colors.neon, borderRadius: 10, padding: 16, alignItems: "center" },
  buttonText: { color: colors.bg, fontWeight: "900", letterSpacing: 2 },
  chatBox: { gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chatTheirs: { gap: 2 },
  chatMine: { gap: 2, alignItems: "flex-end" },
  chatAuthor: { color: colors.muted, fontSize: 10, letterSpacing: 1, fontWeight: "800", textTransform: "uppercase" },
  chatInput: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, color: colors.text, backgroundColor: colors.surface },
  sendButton: { backgroundColor: colors.neon, borderRadius: 10, paddingHorizontal: 16, justifyContent: "center" },
  sendText: { color: colors.bg, fontWeight: "900", letterSpacing: 1 },
});
