"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MeResponse } from "@essentials/auth";
import { ApiError, session } from "@/lib/session";

/**
 * `signed-out` means the server answered 401/403: there is no session.
 * `unreachable` means the identity call failed transiently (429, 5xx, offline):
 * the session may still be fine, so the last known identity is kept and
 * nothing redirects to the sign-in form.
 */
export type AuthStatus = "loading" | "signed-in" | "signed-out" | "unreachable";

interface AuthState {
  me: MeResponse | null;
  loading: boolean;
  /** True once /auth/me has answered for this browser's session cookie. */
  authenticated: boolean;
  status: AuthStatus;
  refresh: () => Promise<MeResponse | null>;
}

const AuthContext = createContext<AuthState>({
  me: null,
  loading: true,
  authenticated: false,
  status: "loading",
  refresh: async () => null,
});

/**
 * Reads the signed-in identity from the API using the httpOnly session cookie.
 * Nothing token-shaped is stored in the browser, so there is no session object
 * to keep in sync — a refresh just asks the API again.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const meRef = useRef<MeResponse | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await session.me();
      meRef.current = next;
      setMe(next);
      setStatus("signed-in");
      return next;
    } catch (error) {
      // 401/403 is the normal "not signed in" answer. Anything else — a
      // throttled answer, a server error, a dropped connection — says nothing
      // about the session, so the last known identity stands and the UI is
      // told the server could not be reached instead of signed out.
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        meRef.current = null;
        setMe(null);
        setStatus("signed-out");
      } else if (!meRef.current) {
        setStatus("unreachable");
      }
      return meRef.current;
    }
  }, []);

  useEffect(() => {
    let active = true;
    refresh().finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  const value = useMemo(
    () => ({ me, loading, authenticated: Boolean(me), status, refresh }),
    [me, loading, status, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
