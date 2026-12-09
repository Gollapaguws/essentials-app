import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import {
  api,
  ApiError,
  type BudgetNight,
  type BudgetOverview,
  type ManagedEventRow,
} from "@essentials/api-client";
import { colors, type } from "../../../theme";
import { formatRand, formatRemaining, formatSlotFee } from "../../../lib/money";
import { budgetState, slotFillLabel } from "../../../lib/budget";
import {
  planFromEvent,
  validatePlan,
  type PlanErrors,
  type SlotPlanForm,
} from "../../../lib/slotPlan";

/** Text inputs stay strings until save; the money is numbers. */
interface FormText {
  djFeePerHour: string;
  budget: string;
}

/** The promoter's application queue for this night (web: the applications panel). */
interface ApplicationRow {
  id: string;
  slot?: string | null;
  status: string;
  performanceFee: number;
  artist: { stageName: string };
}

const toText = (form: SlotPlanForm): FormText => ({
  djFeePerHour: String(form.djFeePerHour),
  budget: String(form.budget),
});

const toPlan = (text: FormText): SlotPlanForm => ({
  djFeePerHour: Number(text.djFeePerHour),
  budget: Number(text.budget),
});

/** Promoter-only money screen (web: Events → Edit). Times are set at confirmation. */
export default function SlotsAndBudget() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [role, setRole] = useState<string | null>(null);
  const [event, setEvent] = useState<ManagedEventRow | null>(null);
  const [budget, setBudget] = useState<BudgetNight | null>(null);
  const [form, setForm] = useState<FormText | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [errors, setErrors] = useState<PlanErrors>({});
  // A refusal from the API, shown verbatim: the API decides, this screen reports.
  const [refusal, setRefusal] = useState<string | null>(null);
  // Loaded only when a refusal needs explaining: whose application is holding the budget.
  const [applications, setApplications] = useState<ApplicationRow[] | null>(null);
  const [loadingApplications, setLoadingApplications] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const me = await api.get<{ user: { role: string | null } }>("/auth/me");
      setRole(me.user.role);
      if (me.user.role !== "promoter" && me.user.role !== "admin") {
        setLoading(false);
        return;
      }

      // The money lives on the manage row; GET /events/:id has no slots and
      // strips the budget from anyone who does not manage the night.
      const rows = await api.get<ManagedEventRow[]>("/events/manage/list?limit=200");
      const row = rows.find((r) => r.id === id);
      if (!row) {
        setLoadError("Couldn't find this night in your list. Open it from Events and retry.");
        setLoading(false);
        return;
      }
      setEvent(row);
      setForm((current) => current ?? toText(planFromEvent(row)));

      // Committed/remaining come from the budgets endpoint: manage/list sums
      // allocated slot fees, budgets sums actual booking fees.
      try {
        const overview = await api.get<BudgetOverview>("/events/budgets");
        setBudget(overview.nights.find((n) => n.id === id) ?? null);
      } catch {
        // A door-only account can read the list but not the budgets; the fee is still editable.
        setBudget(null);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn't load this night.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setEvent(null);
    setForm(null);
    setBudget(null);
    setRefusal(null);
    setSaved(null);
    setErrors({});
    setLoading(true);
    load();
  }, [id, load]);

  const save = async () => {
    if (!form) return;
    setSaved(null);
    setRefusal(null);
    const plan = toPlan(form);
    const found = validatePlan(plan);
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      // Times are not planned here: the promoter writes them when confirming a DJ.
      await api.patch(`/events/${id}`, { djFeePerHour: plan.djFeePerHour, budget: plan.budget });
      setSaved("Saved.");
      const rows = await api.get<ManagedEventRow[]>("/events/manage/list?limit=200");
      const row = rows.find((r) => r.id === id);
      if (row) {
        setEvent(row);
        setForm(toText(planFromEvent(row)));
      }
      try {
        const overview = await api.get<BudgetOverview>("/events/budgets");
        setBudget(overview.nights.find((n) => n.id === id) ?? null);
      } catch {
        setBudget(null);
      }
    } catch (err) {
      // Budget below what is committed, or a role the API refuses: show the
      // API's sentence and keep the promoter's edits on screen.
      setRefusal(err instanceof ApiError || err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const loadApplications = async () => {
    setLoadingApplications(true);
    try {
      setApplications(await api.get<ApplicationRow[]>(`/artists/applications?eventId=${id}`));
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : "Couldn't load applications.");
    } finally {
      setLoadingApplications(false);
    }
  };

  if (loading) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={colors.neon} />
        <Text style={{ color: colors.muted, marginTop: 8 }}>Loading the night…</Text>
      </View>
    );
  }

  if (role !== "promoter" && role !== "admin") {
    return (
      <View style={s.center}>
        <Text style={{ color: colors.text, fontWeight: "800" }}>Promoters only</Text>
        <Text style={[s.meta, { textAlign: "center", marginTop: 6 }]}>
          A venue manager can read the night and its budget, but the fee is set by the promoter.
        </Text>
      </View>
    );
  }

  if (loadError || !event || !form) {
    return (
      <View style={s.center}>
        <Text style={{ color: colors.danger, textAlign: "center" }}>{loadError ?? "Couldn't load this night."}</Text>
        <Pressable onPress={load} style={s.retry} accessibilityRole="button">
          <Text style={s.retryText}>RETRY</Text>
        </Pressable>
      </View>
    );
  }

  const plan = toPlan(form);
  const state = budget ? budgetState(budget) : null;
  const freeNight = plan.djFeePerHour === 0;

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
      <Text style={[type.display, { color: colors.neon, fontSize: 26 }]}>{event.title}</Text>
      <Text style={s.meta}>
        {event.venue.name} · {new Date(event.date).toDateString()}
      </Text>

      {refusal && (
        <View style={s.banner} accessibilityRole="alert">
          <Text style={s.bannerText}>{refusal}</Text>
          <Pressable
            accessibilityRole="button"
            disabled={loadingApplications}
            onPress={loadApplications}
            style={[s.bannerButton, loadingApplications && { opacity: 0.6 }]}
          >
            <Text style={s.bannerButtonText}>
              {loadingApplications ? "LOADING…" : "REVIEW APPLICATIONS"}
            </Text>
          </Pressable>
          {applications?.map((application) => (
            <Text key={application.id} style={s.applicationRow}>
              {application.artist.stageName}
              {application.slot ? ` · ${application.slot}` : ""} · {application.status} ·{" "}
              {formatRand(application.performanceFee)}
            </Text>
          ))}
          {applications?.length === 0 && (
            <Text style={s.meta}>No applications on this night.</Text>
          )}
        </View>
      )}
      {saved && <Text style={{ color: colors.neon }}>{saved}</Text>}

      <View style={s.card}>
        <Text style={s.cardTitle}>BUDGET</Text>
        {budget && state ? (
          <>
            <View style={s.spread}>
              <Text style={s.figure}>{budget.budget > 0 ? formatRand(budget.budget) : "No ceiling set"}</Text>
              <Text style={[s.badge, state.over && { color: colors.danger }]}>{state.label}</Text>
            </View>
            <Text style={s.meta}>
              {formatRand(budget.committed)} committed · {formatRemaining(budget.remaining)} ·{" "}
              {slotFillLabel(budget)}
            </Text>
          </>
        ) : (
          <Text style={s.meta}>
            These figures need the budgets view, which this account cannot read. The ceiling below is
            still editable.
          </Text>
        )}
        <Field
          label="BUDGET CEILING (R)"
          value={form.budget}
          onChange={(v) => setForm({ ...form, budget: v })}
          keyboardType="number-pad"
          error={errors.budget}
        />
        <Text style={s.hint}>
          A ceiling under what is already committed is refused. Raising it is how you unblock a
          confirmation once the night is full.
        </Text>
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>DJ FEE</Text>
        <View style={s.spread}>
          <View style={{ flex: 1 }}>
            <Field
              label="DJ FEE / HOUR (R)"
              value={form.djFeePerHour}
              onChange={(v) => setForm({ ...form, djFeePerHour: v })}
              keyboardType="number-pad"
              editable={!freeNight}
              error={errors.djFeePerHour}
            />
          </View>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: freeNight }}
            onPress={() => setForm({ ...form, djFeePerHour: freeNight ? "500" : "0" })}
            style={[s.freeToggle, freeNight && s.freeOn]}
          >
            <Text style={[s.freeText, freeNight && { color: colors.bg }]}>FREE</Text>
          </Pressable>
        </View>
        <Text style={s.meta}>
          {freeNight
            ? "Free gig — every set pays R0 and DJs play unpaid."
            : `${formatRand(plan.djFeePerHour)} per hour · a confirmed set is priced on its length`}
        </Text>
        <Text style={s.hint}>
          Set times are written when you confirm an artist on the applications page.
        </Text>

        <Pressable
          accessibilityRole="button"
          onPress={save}
          disabled={saving}
          style={[s.save, saving && { opacity: 0.6 }]}
        >
          <Text style={s.saveText}>{saving ? "SAVING…" : "SAVE FEE & BUDGET"}</Text>
        </Pressable>
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>ALLOCATED SETS</Text>
        {event.slots.length ? (
          event.slots.map((slot) => (
            <View key={slot.id} style={s.block}>
              <View style={s.slotRow}>
                <View style={{ flexShrink: 1 }}>
                  <Text style={s.slotLabel}>{slot.label}</Text>
                  <Text style={s.meta}>
                    {slot.role ?? "set"}
                    {slot.bpmRange ? ` · ${slot.bpmRange} BPM` : ""}
                    {slot.confirmed ? " · filled" : ""}
                  </Text>
                </View>
                <Text style={s.slotFee}>{formatSlotFee(slot.fee)}</Text>
              </View>
              {slot.confirmed ? <Text style={s.meta}>Confirmed — fee locked.</Text> : null}
            </View>
          ))
        ) : (
          <Text style={s.meta}>
            No times yet — {event.slotCount ?? 10} slots are open, each one filled when you confirm
            an artist.
          </Text>
        )}
        {!!event.slots.length && (
          <Text style={s.meta}>
            {event.slots.length} of {event.slotCount ?? 10} slots have a set time.
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

function Field({
  label,
  value,
  onChange,
  keyboardType,
  error,
  editable = true,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  keyboardType?: "number-pad" | "numbers-and-punctuation";
  error?: string;
  editable?: boolean;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType}
        editable={editable}
        placeholderTextColor={colors.muted}
        style={[s.input, !editable && { opacity: 0.5 }, error && { borderColor: colors.danger }]}
      />
      {error ? <Text style={{ color: colors.danger, fontSize: 12 }}>{error}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
  cardTitle: { color: colors.neon, fontWeight: "800", letterSpacing: 1, fontSize: 12 },
  meta: { color: colors.muted, fontSize: 12 },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  spread: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  figure: { color: colors.text, fontWeight: "800", fontSize: 20 },
  badge: { color: colors.neon, fontWeight: "800", fontSize: 11, textTransform: "uppercase" },
  label: { color: colors.muted, fontSize: 10, letterSpacing: 1, fontWeight: "700" },
  input: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    color: colors.text,
    backgroundColor: colors.bg,
  },
  freeToggle: {
    minHeight: 44,
    minWidth: 64,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.neon,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  freeOn: { backgroundColor: colors.neon },
  freeText: { color: colors.neon, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  save: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: colors.neon,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  saveText: { color: colors.bg, fontWeight: "900", letterSpacing: 1, fontSize: 13 },
  banner: { borderWidth: 1, borderColor: colors.danger, borderRadius: 12, padding: 12, backgroundColor: colors.surface },
  bannerText: { color: colors.danger, fontSize: 13, lineHeight: 18 },
  bannerButton: {
    marginTop: 8,
    minHeight: 44,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  bannerButtonText: { color: colors.danger, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  applicationRow: { color: colors.text, fontSize: 12, marginTop: 6 },
  block: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 8 },
  slotRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10, minHeight: 44 },
  slotLabel: { color: colors.text, fontWeight: "700" },
  slotFee: { color: colors.neon, fontWeight: "800" },
  retry: { borderWidth: 1, borderColor: colors.neon, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { color: colors.neon, fontWeight: "800" },
});
