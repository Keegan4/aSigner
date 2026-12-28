"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";

import { Callout } from "@/components/ui/Callout";
import { InSight, SomebodyElse } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { actingAs, isOtherUser, request } from "@/lib/request";

/**
 * Things of one user in a long list, to look through and delete. `load` is as in useLoad and names
 * the user; null stands for nobody signed in. What was loaded stays, with what was added to it.
 */
export function useOwnList<T extends { user: number }>(load: (shown?: T) => Promise<T | null>) {
  const { state, setData, retry } = useLoad<T | null>((shown) => load(shown ?? undefined), { stay: true });
  const user = state.status === "ready" ? state.data?.user : undefined;
  /** Each with the user whose list it is about, since the next one is not to be told. */
  const [failed, setFailed] = useState<{ user?: number; text: string } | null>(null);
  const [refused, setRefused] = useState<{ user?: number } | null>(null);
  const clear = useCallback(() => {
    setFailed(null);
    setRefused(null);
  }, []);
  useEffect(() => clear, [clear]); // on leaving the page, which only hides it

  /** Says what could not be done, or that somebody else has signed in if `error` is that. Null takes the first back. */
  const say = (text: string | null, error?: unknown) =>
    isOtherUser(error) ? setRefused({ user }) : setFailed(text === null ? null : { user, text });

  /** Resolves true when it is gone. If not, that is said. */
  async function remove(path: string, text: string): Promise<boolean> {
    try {
      const { ok, status } = await request(path, { method: "DELETE", headers: actingAs(user!) });
      // 404 means it is already gone, which is what was asked for.
      if (ok || status === 404) {
        clear();
        return true;
      }
      say(text);
    } catch (error) {
      say(text, error);
    }
    return false;
  }

  const trouble: ReactNode =
    refused && refused.user === user ? (
      <SomebodyElse />
    ) : (
      failed?.user === user &&
      failed && (
        <Callout tone="danger" role="alert">
          {failed.text}
        </Callout>
      )
    );
  return { state, setData, retry, trouble: trouble && <InSight>{trouble}</InSight>, say, clear, remove };
}
