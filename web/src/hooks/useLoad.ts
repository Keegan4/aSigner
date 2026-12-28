"use client";

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";

import { problem } from "@/lib/request";

export type Loaded<T> =
  | { status: "loading" }
  /** `message` is a sentence to show. */
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

/** What failed on the page shown. Whatever made one request fail has usually failed the others too. */
const failed = new Set<() => void>();
/** Only for a page that loads some other way, so that its "Try again" is one for the header as well. */
export const retryAll = () => [...failed].forEach((again) => again());

/**
 * Loads what a page shows, each time it is shown and when `key` changes. On an
 * error, `retry` asks again for everything on the page that failed, and coming
 * back online does so by itself. `keep` may say that data already there is to
 * stay as it is when the page is shown again. An answer on its way while
 * `setData` changes what is there is not used, since it may be from before the
 * change, and asked for once more.
 *
 * `load` must end by itself, as `request` does.
 */
export function useLoad<T>(
  load: () => Promise<T>,
  { key = "", keep }: { key?: string; keep?: (data: T) => boolean } = {},
): { state: Loaded<T>; setData: Dispatch<SetStateAction<T>>; retry: () => void } {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, keep, state });
  const changes = useRef(0);
  useEffect(() => {
    latest.current = { load, keep, state };
  });

  useEffect(() => {
    const { load, keep, state } = latest.current;
    if (state.status === "ready" && keep?.(state.data)) return;
    let left = false;
    let wrong = false;
    let cameBack = false;
    const before = changes.current;
    // Listens from the start: the connection may be back before a request it broke is known to have failed.
    const online = () => {
      if (wrong) again();
      else cameBack = true;
    };
    const again = () => {
      setState({ status: "loading" });
      setAttempt((n) => n + 1);
    };
    window.addEventListener("online", online);
    load()
      .then(
        (data): Loaded<T> => ({ status: "ready", data }),
        (error): Loaded<T> => ({ status: "error", message: problem(error) }),
      )
      .then((next) => {
        if (left) return;
        wrong = next.status === "error";
        if (wrong && cameBack) again();
        else if (!wrong && changes.current !== before) setAttempt((n) => n + 1);
        else setState(next);
      });
    return () => {
      left = true;
      window.removeEventListener("online", online);
    };
  }, [key, attempt]);

  const wrong = state.status === "error";
  useEffect(() => {
    if (!wrong) return;
    const again = () => {
      setState({ status: "loading" });
      setAttempt((n) => n + 1);
    };
    failed.add(again);
    return () => void failed.delete(again);
  }, [wrong]);

  const setData = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    if (latest.current.state.status === "ready") changes.current++;
    setState((s) =>
      s.status === "ready" ? { status: "ready", data: next instanceof Function ? next(s.data) : next } : s,
    );
  }, []);
  return { state, setData, retry: retryAll };
}
