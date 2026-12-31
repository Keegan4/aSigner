"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Me } from "@/lib/api";
import { onOtherUser } from "@/lib/otherUser";
import { request } from "@/lib/request";
import { SIGNED_IN_LATELY, storedFlag } from "@/lib/storedFlag";

const GOOGLE = { href: "/api/auth/login", label: "Sign in with Google", how: "with Google" };
const LOCAL = { href: "/api/auth/dev-login", label: "Local sign-in", how: "locally" };

export type Session = {
  /** undefined while loading, null when signed out or the server is not reachable. */
  me: Me | null | undefined;
  /** The first user this tab knew of since it was loaded, whose things may be on screen; null for none. */
  openedFor: number | null;
  /** Who is signed in could not be found out; `retry` asks again. */
  failed: boolean;
  retry: () => void;
  /** The ways to sign in, the best one first; none where none is set up. Google alone until the server has said. */
  waysIn: (typeof GOOGLE)[];
  /** Resolves false when it did not work, and the user is still signed in. */
  signOut: () => Promise<boolean>;
};

const SessionContext = createContext<Session | null>(null);

/**
 * Asks the server who is signed in and which sign-in methods it offers, for the
 * header and the home page. Another tab may sign in, also as somebody else, so it
 * asks again when the tab is come back to, and when the server says so to a page.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  // Apart, because practice waits for the user's name, and for nothing else here.
  const { state, setData, retry } = useLoad(() => getJson<Me>("/api/me"));
  const { state: methods } = useLoad(() => getJson<{ google: boolean; dev: boolean }>("/api/auth/methods"));
  const me = state.status === "ready" ? state.data : state.status === "error" ? null : undefined;

  const [openedFor, setOpenedFor] = useState<number | null>(null);
  if (me && openedFor === null) setOpenedFor(me.id);

  const failed = state.status === "error";
  useEffect(() => {
    if (state.status === "ready") storedFlag(SIGNED_IN_LATELY, false).set(state.data !== null);
  }, [state]);
  // Nothing but the name changes here: what a page holds, such as takes not yet saved, is not to be lost.
  useEffect(() => {
    let asking = false;
    let again = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      if (asking) {
        again = true; // the answer on its way may be from before
        return;
      }
      asking = true;
      let now: Me | null | undefined;
      do {
        again = false;
        now = await getJson<Me>("/api/me").catch(() => undefined);
      } while (again);
      asking = false;
      if (now === undefined) return;
      if (failed) retry(); // the server is back, for the page as well
      else setData((me) => (now?.id === me?.id ? me : now));
    };
    const stop = onOtherUser(check);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check); // from another window beside this one
    return () => {
      stop();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [setData, failed, retry]);

  // A page out of the back/forward cache may be from before a sign-out, and still show what is that user's.
  // Nothing is lost by loading it again: whatever it held was given up when it was left (hooks/useTakes.ts asks).
  const signedOut = useRef(false);
  useBroughtBack(async () => {
    if (openedFor === null) return;
    const now = signedOut.current ? null : await getJson<Me>("/api/me").catch(() => undefined);
    if (now !== undefined && now?.id !== openedFor) window.location.reload();
  });

  const signOut = useCallback(async () => {
    const res = await request("/api/auth/logout", { method: "POST" }).catch(() => null);
    if (!res?.ok) return false;
    signedOut.current = true;
    storedFlag(SIGNED_IN_LATELY, false).set(false);
    // A full page load of the home page (not a client-side navigation), so nothing personal stays on screen.
    window.location.assign(new URL("/", window.location.href));
    return true;
  }, []);

  const { google, dev } = (methods.status === "ready" && methods.data) || { google: true, dev: false };
  const waysIn = [...(google ? [GOOGLE] : []), ...(dev ? [LOCAL] : [])];
  const session = { me, openedFor, failed, retry, waysIn, signOut };
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

/**
 * The user this page was opened for, to be named to the server by whatever stores
 * something. Not simply who is signed in: that may have changed since, and is in the
 * header. Undefined until it is known, null when nobody is.
 */
export function usePageUser(): number | null | undefined {
  const { me, openedFor } = useSession();
  return openedFor ?? (me === undefined ? undefined : null);
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs a SessionProvider (app/layout.tsx).");
  return session;
}
