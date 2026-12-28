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

type Options<T> = {
  /** Loads again when it changes. */
  key?: string;
  /** Whether what is there is to stay as it is, and nothing to be asked, when the page is shown again. */
  keep?: (data: T) => boolean;
  /**
   * For a page that holds more than what it loaded: what is there also outlasts a later load that
   * fails. Not one that fails with 409, for what is there is then somebody else's.
   */
  stay?: boolean;
};

/**
 * Loads what a page shows, each time it is shown. On an error, `retry` asks again for everything on
 * the page that failed, and coming back online does so by itself. Change what is there only through
 * `setData`: an answer on its way meanwhile may be from before the change, so it is not used.
 *
 * `load` is given what is there already, if anything, and must end by itself, as `request` does.
 */
export function useLoad<T>(
  load: (shown?: T) => Promise<T>,
  { key = "", keep, stay = false }: Options<T> = {},
): { state: Loaded<T>; setData: Dispatch<SetStateAction<T>>; retry: () => void } {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, keep, stay, state });
  /** Counts what `setData` was called for. */
  const changes = useRef(0);
  /** Answers in a row that a change overtook. */
  const overtaken = useRef(0);
  useEffect(() => {
    latest.current = { load, keep, stay, state };
  });

  const askAgain = useCallback(() => setAttempt((n) => n + 1), []);
  const startOver = useCallback(() => {
    setState({ status: "loading" });
    askAgain();
  }, [askAgain]);

  useEffect(() => {
    const { load, keep, state } = latest.current;
    if (state.status === "ready" && keep?.(state.data)) return;
    let left = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const before = changes.current;

    // Listens from the start: the connection may be back before a request it broke is known to have failed.
    let cameBack = false;
    let onceBack: (() => void) | undefined;
    const online = () => {
      cameBack = true;
      onceBack?.();
    };
    window.addEventListener("online", online);

    const answered = (data: T) => {
      if (left) return;
      if (changes.current === before) {
        overtaken.current = 0;
        setState({ status: "ready", data });
      } else if (++overtaken.current === 1) askAgain();
      else onceSettled(); // or a run of changes would ask after each
    };
    const onceSettled = () => {
      const seen = changes.current;
      timer = setTimeout(() => (changes.current === seen ? askAgain() : onceSettled()), SETTLED_MS);
    };
    const refused = (error: unknown) => {
      if (left) return;
      overtaken.current = 0;
      const { stay, state } = latest.current;
      const theirs = !(error instanceof RequestError && error.status === 409);
      const stays = stay && theirs && state.status === "ready";
      if (!stays) setState({ status: "error", message: problem(error) });
      onceBack = stays ? askAgain : startOver;
      if (cameBack) onceBack();
    };
    load(state.status === "ready" ? state.data : undefined).then(answered, refused);
    return () => {
      left = true;
      clearTimeout(timer);
      window.removeEventListener("online", online);
    };
  }, [key, attempt, askAgain, startOver]);

  const wrong = state.status === "error";
  useEffect(() => {
    if (!wrong) return;
    failed.add(startOver);
    return () => void failed.delete(startOver);
  }, [wrong, startOver]);

  const setData = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    if (latest.current.state.status === "ready") changes.current++;
    setState((s) =>
      s.status === "ready" ? { status: "ready", data: next instanceof Function ? next(s.data) : next } : s,
    );
  }, []);
  return { state, setData, retry: retryAll };
}
