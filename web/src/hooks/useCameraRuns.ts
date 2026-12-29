"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";

/**
 * Whether the camera has given a picture, and what to call when it does and when it has ended. The page is there
 * long before the camera is, and the camera starts afresh with a page that is come back to, which was only hidden.
 */
export function useCameraRuns(): [runs: boolean, seen: () => void, ended: () => void] {
  const [runs, setRuns] = useState(false);
  /** The same, so that React is not asked for every picture: it renders once more each time after anything has changed. */
  const known = useRef(false);
  const tell = useCallback((now: boolean) => {
    if (now === known.current) return;
    known.current = now;
    setRuns(now);
  }, []);
  const ended = useCallback(() => tell(false), [tell]);
  useEffect(() => ended, [ended]);
  useBroughtBack(ended);
  return [runs, useCallback(() => tell(true), [tell]), ended];
}
