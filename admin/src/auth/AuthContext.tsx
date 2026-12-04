import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, refreshSession, tokens } from "../api/client";
import type { Profile } from "../api/types";
import { NOT_ADMIN } from "./messages";

type Status = "restoring" | "signedOut" | "signedIn";

interface AuthValue {
  status: Status;
  user: Profile | null;
  logIn(email: string, password: string): Promise<void>;
  logOut(): Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);


export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>(tokens.refresh ? "restoring" : "signedOut");
  const [user, setUser] = useState<Profile | null>(null);

  const signOutLocally = useCallback(() => {
    setUser(null);
    setStatus("signedOut");
  }, []);

  // Restore a session from the tab's refresh token.
  useEffect(() => {
    if (status !== "restoring") return;
    let cancelled = false;
    (async () => {
      const ok = await refreshSession();
      const me = ok ? await api.get<Profile>("/me").catch(() => null) : null;
      if (cancelled) return;
      if (me?.role === "admin") {
        setUser(me);
        setStatus("signedIn");
      } else {
        tokens.clear();
        signOutLocally();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, signOutLocally]);

  useEffect(() => tokens.onCleared(signOutLocally), [signOutLocally]);

  const logIn = useCallback(async (email: string, password: string) => {
    const session = await api.login(email, password);
    if (session.user.role !== "admin") {
      await api.logout();
      throw new ApiError(403, NOT_ADMIN);
    }
    setUser(session.user);
    setStatus("signedIn");
  }, []);

  const logOut = useCallback(async () => {
    await api.logout();
    signOutLocally();
  }, [signOutLocally]);

  const value = useMemo(() => ({ status, user, logIn, logOut }), [status, user, logIn, logOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
