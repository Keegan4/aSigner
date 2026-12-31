"use client";

import { type RefObject, useCallback, useEffect, useEffectEvent, useRef } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";

/** Often enough to know of it within the one second of a take or attempt. */
const CHECK_MS = 200;
/** How many checks a camera may give no picture for: four seconds in which this page could have shown one. */
const PATIENCE = 20;

/** Whether the camera shown in `box` was ended by something other than this page. */
const trackEnded = (box: HTMLElement | null) => {
  const stream = box?.querySelector("video")?.srcObject;
  return stream instanceof MediaStream && stream.getVideoTracks().some((track) => track.readyState === "ended");
};

/** Whether the middle of `box` is on screen with nothing over it: a browser need not show a video that nobody sees. */
const inSight = (box: HTMLElement | null) => {
  const { left, top, width, height } = box?.getBoundingClientRect() ?? new DOMRect();
  return Boolean(box?.contains(document.elementFromPoint(left + width / 2, top + height / 2)));
};

/**
 * Calls `then` when the camera has ended. A phone may do that while it is locked, in a call or in another app, and
 * says nothing: the last picture stays, and browsers go on counting time on it, so that it would be tracked, and
 * recorded, as if somebody stood still. Or it only gives no more pictures: after a laptop's lid was closed, when
 * another program has taken it, or when the tracker broke.
 *
 * Returns what to call for each picture that was tracked, and for each new one that the browser shows, which not
 * every browser tells. And what to call when the camera is known to have ended.
 */
export function useCameraEnd(
  box: RefObject<HTMLElement | null>,
  then: () => void,
): [tracked: () => void, shown: () => void, ended: () => void] {
  /** Since the camera was started. */
  const count = useRef({ tracked: 0, shown: 0 });
  /** How many checks in a row have found nothing new. */
  const still = useRef({ tracked: 0, shown: 0 });
  const ended = () => {
    count.current = { tracked: 0, shown: 0 };
    still.current = { tracked: 0, shown: 0 };
    then();
  };
  useBroughtBack(ended);
  const latest = useEffectEvent(ended);
  useEffect(() => {
    let before = count.current;
    const timer = setInterval(() => {
      const now = { ...count.current };
      const visible = now.tracked > 0 && document.visibilityState !== "hidden";
      // Counted in checks and not by the clock, so that neither sleep nor a page too busy to draw counts.
      for (const kind of ["tracked", "shown"] as const)
        still.current[kind] = visible && now[kind] > 0 && now[kind] === before[kind] ? still.current[kind] + 1 : 0;
      before = now;
      if (still.current.shown > 0 && !inSight(box.current)) still.current.shown = 0;
      const { tracked, shown } = still.current;
      if (visible && (trackEnded(box.current) || Math.max(tracked, shown) >= PATIENCE)) latest();
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
      count.current = { tracked: 0, shown: 0 };
    };
  }, [box]);
  return [
    useCallback(() => void (count.current.tracked += 1), []),
    useCallback(() => void (count.current.shown += 1), []),
    ended,
  ];
}
