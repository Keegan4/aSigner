"use client";

import { type RefObject, useCallback, useEffect, useEffectEvent, useRef } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";

/** Often enough to know of it within the one second of a take or attempt. */
const CHECK_MS = 200;
/** How many checks a camera may give no picture for, once the page is in front again. */
const PATIENCE = 20;

/** Whether the camera shown in `box` was ended by something other than this page. */
const trackEnded = (box: HTMLElement | null) => {
  const stream = box?.querySelector("video")?.srcObject;
  return stream instanceof MediaStream && stream.getVideoTracks().some((track) => track.readyState === "ended");
};

/**
 * Calls `then` when the camera has ended. A phone may do that while it is locked, in a call or in another app, and
 * says nothing: the last picture stays, and browsers go on counting time on it, so that it would be tracked, and
 * recorded, as if somebody stood still. Returns what to call for each picture.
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
    let left = 0;
    let before = 0;
    const back = () => {
      left = document.visibilityState === "hidden" ? 0 : PATIENCE;
      before = seen.current;
    };
    const timer = setInterval(() => {
      if (seen.current === 0 || document.visibilityState === "hidden") return;
      if (seen.current !== before) left = 0; // it goes on
      if (trackEnded(box.current) || (left > 0 && --left === 0)) latest();
    }, CHECK_MS);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      seen.current = 0;
    };
  }, [box]);
  return useCallback(() => void (seen.current += 1), []);
}
