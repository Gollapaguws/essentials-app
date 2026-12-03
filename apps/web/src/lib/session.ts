import { API_URL } from "@essentials/api-client";
import type { MeResponse } from "@essentials/auth";

/**
 * The dashboard's auth calls. There is no token here on purpose: the API sets
 * one httpOnly cookie and keeps the Supabase session server-side, so every
 * request just needs `credentials: "include"`.
 */
/**
 * The HTTP status survives the throw so callers can tell "signed out"
 * (401/403) from "try again" (429/5xx). Collapsing both into a plain Error
 * is what bounced throttled users back to the sign-in form.
 */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** True when the call failed for a reason a retry may fix (never sign out for these). */
export function isTransient(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 429 || error.status >= 500 || error.status === 0;
  }
  // The request never completed (offline, reset): retryable by definition.
  return error instanceof TypeError;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  // Identity and auth calls must never be served a 304 from the HTTP cache:
  // a revalidation answer has no body, and parsing it threw — which the
  // callers below read as "signed out".
  const res = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      const raw = body?.message ?? body?.error_description;
      message = Array.isArray(raw) ? raw.join(", ") : (raw ?? message);
    } catch {
      // Not JSON: the status is what we have.
    }
    throw new ApiError(message, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** One row per signed-in browser; `id` names the row, not the cookie. */
export interface DashboardDevice {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  aal: string;
  current: boolean;
}

export interface MfaFactor {
  id: string;
  name: string | null;
  status: string | null;
}

export const session = {
  login: (email: string, password: string) =>
    call<{ ok: true }>("/auth/session", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () => call<void>("/auth/session", { method: "DELETE" }),

  /** Swap a site Supabase session (e.g. Google) for the dashboard cookie. */
  adopt: (accessToken: string, refreshToken?: string | null) =>
    call<{ ok: true }>("/auth/session/token", {
      method: "POST",
      body: JSON.stringify({ accessToken, refreshToken: refreshToken ?? undefined }),
    }),

  me: () => call<MeResponse>("/auth/me"),

  devices: () => call<{ sessions: DashboardDevice[] }>("/auth/sessions"),

  /** Hash signed by the API for the support widget; no secret leaves the server. */
  agentIdentity: () =>
    call<{
      userID: string;
      userHash: string;
      context: {
        role: string;
        summary: string;
        facts: Record<string, number>;
        states: Record<string, string>;
      };
    }>("/auth/agent-identity"),

  revokeDevice: (id: string) =>
    call<void>(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),

  /** Ask for a recovery mail; the link returns to `path` on this origin. */
  recover: (email: string, path: string) =>
    call<{ ok: true }>("/auth/password/recover", {
      method: "POST",
      body: JSON.stringify({ email, path }),
    }),

  /** Finish the emailed link — the code pairs with a server-held verifier. */
  exchange: (code: string) =>
    call<{ ok: true }>("/auth/session/exchange", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  setPassword: (password: string) =>
    call<{ ok: true }>("/auth/password", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  factors: () => call<{ totp: MfaFactor[] }>("/auth/mfa/factors"),

  enroll: () =>
    call<{ id: string; secret: string; uri: string }>("/auth/mfa/enroll", { method: "POST" }),

  challenge: (factorId: string) =>
    call<{ id: string }>("/auth/mfa/challenge", {
      method: "POST",
      body: JSON.stringify({ factorId }),
    }),

  verify: (factorId: string, challengeId: string, code: string) =>
    call<{ ok: true }>("/auth/mfa/verify", {
      method: "POST",
      body: JSON.stringify({ factorId, challengeId, code }),
    }),

  recoveryStatus: () => call<{ remaining: number; total: number }>("/auth/mfa/recovery"),

  generateRecovery: () =>
    call<{ codes: string[] }>("/auth/mfa/recovery", { method: "POST" }),

  consumeRecovery: (code: string) =>
    call<{ ok: true }>("/auth/mfa/recovery/consume", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
};
