"use client";

import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";

import { problem, RequestError } from "@/lib/request";

export type Loaded<T> =
  | { status: "loading" }
  /** `message` is a sentence to show. */
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

/** Longer than from one take to the next (hooks/useTakes.ts), so that a run of them counts as one change. */
const SETTLED_MS = 10_000;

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
 * change, and asked for once more. If that is overtaken as well, it is asked
 * for again only when nothing has changed for a while. With `stay`, what is
 * there also outlasts a later load that fails: for a page that holds more than
 * what it loaded. Not one that fails with 409, for what is there is then
 * somebody else's.
 *
 * `load` is given what is there already, if anything, and must end by itself, as `request` does.
 */
export function useLoad<T>(
  load: (shown?: T) => Promise<T>,
  { key = "", keep, stay = false }: { key?: string; keep?: (data: T) => boolean; stay?: boolean } = {},
): { state: Loaded<T>; setData: Dispatch<SetStateAction<T>>; retry: () => void } {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, keep, stay, state });
  const changes = useRef(0);
  /** Answers in a row that a change overtook. */
  const overtaken = useRef(0);
  useEffect(() => {
    latest.current = { load, keep, stay, state };
  });

  useEffect(() => {
    const { load, keep, state } = latest.current;
    if (state.status === "ready" && keep?.(state.data)) return;
    let left = false;
    let wrong = false;
    let notTheirs = false;
    let cameBack = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const before = changes.current;
    // Listens from the start: the connection may be back before a request it broke is known to have failed.
    const online = () => {
      if (wrong) again();
      else cameBack = true;
    };
    const stays = () => latest.current.stay && !notTheirs && latest.current.state.status === "ready";
    const again = () => {
      if (!stays()) setState({ status: "loading" });
      setAttempt((n) => n + 1);
    };
    const onceSettled = () => {
      const seen = changes.current;
      timer = setTimeout(() => {
        if (changes.current === seen) setAttempt((n) => n + 1);
        else onceSettled();
      }, SETTLED_MS);
    };
    window.addEventListener("online", online);
    load(state.status === "ready" ? state.data : undefined)
      .then(
        (data): Loaded<T> => ({ status: "ready", data }),
        (error): Loaded<T> => {
          notTheirs = error instanceof RequestError && error.status === 409;
          return { status: "error", message: problem(error) };
        },
      )
      .then((next) => {
        if (left) return;
        wrong = next.status === "error";
        if (wrong && cameBack) again();
        else if (!wrong && changes.current !== before) {
          overtaken.current++;
          if (overtaken.current === 1) setAttempt((n) => n + 1);
          else onceSettled();
        } else {
          overtaken.current = 0;
          if (!wrong || !stays()) setState(next);
        }
      });
    return () => {
      left = true;
      clearTimeout(timer);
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
