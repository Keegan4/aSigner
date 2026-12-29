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

/**
 * Calls `then` when the camera has ended. A phone may do that while it is locked, in a call or in another app, and
 * says nothing: the last picture stays, and browsers go on counting time on it, so that it would be tracked, and
 * recorded, as if somebody stood still. Or it only gives no more pictures: after a laptop's lid was closed, when
 * another program has taken it, or when the tracker broke. Returns what to call for each picture.
 */
export function useCameraEnd(box: RefObject<HTMLElement | null>, then: () => void) {
  /** Pictures since the camera was started. */
  const seen = useRef(0);
  const ended = () => {
    seen.current = 0;
    then();
  };
  useBroughtBack(ended);
  const latest = useEffectEvent(ended);
  useEffect(() => {
    let still = 0;
    let before = 0;
    const timer = setInterval(() => {
      // Counted in checks and not by the clock, so that neither sleep nor a page too busy to draw counts.
      still = seen.current === before ? still + 1 : 0;
      before = seen.current;
      if (seen.current === 0 || document.visibilityState === "hidden") still = 0;
      else if (trackEnded(box.current) || still === PATIENCE) latest();
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
      seen.current = 0;
    };
  }, [box]);
  return useCallback(() => void (seen.current += 1), []);
}
