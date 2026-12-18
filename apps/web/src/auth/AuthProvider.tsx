import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { User } from "../lib/api";
import { api, onSessionLost } from "../lib/session";

/** Who is using the app right now. "loading" = still checking a saved session. */
export type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: User };

interface AuthContextValue {
  state: AuthState;
  login(email: string, password: string): Promise<User>;
  register(name: string, email: string, password: string): Promise<User>;
  logout(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Brings back a remembered session. If the server can't be reached yet (e.g. it's still starting
 * after a restart), keep trying for about half a minute instead of showing the user as logged out.
 * Only a real "session over" answer from the server (which removes the refresh token) stops early.
 */
async function restoreSession(isCancelled: () => boolean): Promise<User | null> {
  for (let attempt = 0; ; attempt++) {
    if (!api.hasRefreshToken() || isCancelled()) return null;
    try {
      if (await api.refreshSession()) return await api.me();
    } catch {
      // A hiccup while loading the user: try again below.
    }
    if (!api.hasRefreshToken() || attempt >= 6) return null;
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 8000)));
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const queryClient = useQueryClient();

  // On first load: if we remember a session, swap the refresh token for a new access token.
  useEffect(() => {
    let cancelled = false;
    restoreSession(() => cancelled).then((user) => {
      if (!cancelled) setState(user ? { status: "authenticated", user } : { status: "anonymous" });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // The server ended the session (refresh token expired or revoked).
  useEffect(
    () =>
      onSessionLost(() => {
        setState({ status: "anonymous" });
        queryClient.clear();
        toast.info("Your session ended. Please log in again.");
      }),
    [queryClient],
  );

  const login = useCallback(async (email: string, password: string) => {
    const user = await api.login(email, password);
    setState({ status: "authenticated", user });
    return user;
  }, []);

  const register = useCallback(async (name: string, email: string, password: string) => {
    const user = await api.register(name, email, password);
    setState({ status: "authenticated", user });
    return user;
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setState({ status: "anonymous" });
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo(() => ({ state, login, register, logout }), [state, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}
