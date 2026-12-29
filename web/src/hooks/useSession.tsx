"use client";

import { createContext, type ReactNode, useCallback, useContext } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Me } from "@/lib/api";
import { request } from "@/lib/request";

export type Session = {
  /** undefined while loading, null when signed out or the server is not reachable. */
  me: Me | null | undefined;
  /** Who is signed in could not be found out; `retry` asks again. */
  failed: boolean;
  retry: () => void;
  /** The server offers the localhost-only developer sign-in. */
  devLogin: boolean;
  /** Resolves false when it did not work, and the user is still signed in. */
  signOut: () => Promise<boolean>;
};

const SessionContext = createContext<Session | null>(null);

/**
 * Asks the server once who is signed in and which sign-in methods it offers,
 * for the header and the home page.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { state, retry } = useLoad(() =>
    Promise.all([getJson<Me>("/api/me"), getJson<{ dev: boolean }>("/api/auth/methods").catch(() => null)]),
  );
  const [me, methods] = state.status === "ready" ? state.data : [state.status === "error" ? null : undefined, null];

  // A page out of the back/forward cache may be from before a sign-out, and still show what is that user's.
  useBroughtBack(async () => {
    if (!me) return;
    const now = await getJson<Me>("/api/me").catch(() => undefined);
    if (now !== undefined && now?.id !== me.id) window.location.reload();
  });

  const signOut = useCallback(async () => {
    const res = await request("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (!res?.ok) return false;
    // A full page load of the home page (not a client-side navigation), so nothing personal stays on screen.
    window.location.assign(new URL("/", window.location.href));
    return true;
  }, []);

  const session = { me, failed: state.status === "error", retry, devLogin: Boolean(methods?.dev), signOut };
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider (app/layout.tsx).");
  return session;
}
