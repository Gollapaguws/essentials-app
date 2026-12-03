/**
 * Thin typed API client shared by mobile + web.
 * Points at the NestJS API. The bearer token comes from the app's Supabase session
 * via a provider registered at startup, so no token is ever persisted here.
 */
export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.EXPO_PUBLIC_API_URL ??
  "http://localhost:4000/api";

export type AccessTokenProvider = () => string | null | Promise<string | null>;

/** A browser Blob, or the { uri, name, type } descriptor React Native's FormData expects. */
export type UploadFile = Blob | { uri: string; name: string; type: string };

let tokenProvider: AccessTokenProvider | null = null;

/** Register how to read the current Supabase access token (null clears it). */
export function setAccessTokenProvider(p: AccessTokenProvider | null): void {
  tokenProvider = p;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

async function currentToken(): Promise<string | null> {
  if (!tokenProvider) return null;
  try {
    return await tokenProvider();
  } catch {
    // A provider failure must not break the request; the API answers 401 if it matters.
    return null;
  }
}

async function toError(res: Response): Promise<ApiError> {
  const raw = await res.text();
  try {
    const body = JSON.parse(raw) as { code?: string; message?: string | string[] };
    const message = Array.isArray(body.message)
      ? body.message.join(", ")
      : (body.message ?? body.code ?? raw);
    return new ApiError(res.status, message || res.statusText, body.code);
  } catch {
    return new ApiError(res.status, raw || res.statusText);
  }
}

async function send(path: string, init: RequestInit | undefined, token: string | null) {
  // FormData must set its own multipart boundary, so only JSON gets the header.
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  return fetch(`${API_URL}${path}`, {
    ...init,
    // The dashboard signs in with an httpOnly cookie; mobile still sends a bearer.
    credentials: "include",
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let token = await currentToken();
  let res = await send(path, init, token);

  // Exactly one retry: the session may have refreshed between sign-in and this call.
  if (res.status === 401 && tokenProvider) {
    token = await currentToken();
    if (token) res = await send(path, init, token);
  }

  if (!res.ok) throw await toError(res);
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string, init?: RequestInit) => request<T>(path, init),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
  /** Multipart upload (images, files), with optional non-file form fields. */
  upload: <T>(
    path: string,
    file: UploadFile,
    field = "file",
    fields?: Record<string, string>,
  ) => {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields ?? {})) body.append(key, value);
    // React Native accepts a file descriptor here; the DOM accepts a Blob.
    body.append(field, file as unknown as Blob);
    return request<T>(path, { method: "POST", body });
  },
  /** POST a JSON body and read a file response, such as a filtered CSV export. */
  download: async (path: string, body?: unknown): Promise<{ blob: Blob; filename: string | null }> => {
    const init: RequestInit = { method: "POST", body: JSON.stringify(body ?? {}) };
    let token = await currentToken();
    let res = await send(path, init, token);
    if (res.status === 401 && tokenProvider) {
      token = await currentToken();
      if (token) res = await send(path, init, token);
    }
    if (!res.ok) throw await toError(res);
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? null;
    return { blob: await res.blob(), filename };
  },
};

// ---- typed endpoints ----
export interface EventSummary {
  id: string; title: string; description?: string; date: string;
  lineup: { artistName: string; slot: string }[];
  dressCode?: string;
  venue: { name: string; lat: number; lng: number; amenities: string[] };
  going: number; capacity: number;
}
// ---- promoter planning (mobile slots & budget) ----

/** One planned slot. `label` is the server's UTC "20:00–21:00" string. */
export interface EventSlotRow {
  id: string; label: string; fee: number;
  startsAt: string; endsAt: string;
  role?: string | null; bpmRange?: string | null; genres?: string | null;
  taken: boolean; confirmed: boolean;
  applicants?: number;
}

/** A night from `GET /events/manage/list` — the row the dashboard's table uses. */
export interface ManagedEventRow {
  id: string; title: string; date: string; status: string; capacity: number;
  venueId: string; venue: { name: string };
  budget: number; djFeePerHour: number;
  slotCount: number | null; slotMinutes: number | null; slotStartMinute: number | null;
  slots: EventSlotRow[];
  committed: number;
}

/** One night from `GET /events/budgets`. `remaining` is null when unbudgeted. */
export interface BudgetNight {
  id: string; title: string; date: string; venue: string;
  budget: number; doorFee: number; doorCommitted: number;
  committed: number; remaining: number | null; overBudget: boolean;
  slots: number; confirmedSlots: number;
}

export interface BudgetOverview {
  nights: BudgetNight[];
  totals: {
    nights: number; budget: number; committed: number; remaining: number;
    overBudgetNights: number; unbudgetedNights: number;
  };
}

/** An open slot from `GET /artists/gig-calendar`, as a DJ sees it. */
export interface OpenGigSlot {
  id: string; label: string; fee: number;
  startsAt: string; endsAt: string;
  role?: string | null; bpmRange?: string | null; genres?: string | null;
  taken: boolean; applicants: number;
}

export interface OpenGigEvent {
  id: string; title: string; date: string;
  venue: { name: string };
  slots: OpenGigSlot[];
}

export interface RsvpResult { status: "attending" | "waitlisted"; going: number; capacity: number }
export interface DoorPass { eventId: string; qrToken: string; headcount: number }
export interface LoyaltyStatus { label: string; cycleVisits: number; target: number; remaining: number; freeEntries: number }
export interface ReferralInfo { code: string; link: string; invited: number; rewarded: number }
