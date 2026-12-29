"use client";

import { useCallback, useEffect, useState } from "react";

import { useBroughtBack } from "@/hooks/useBroughtBack";

/**
 * Whether the camera has given a picture, and what to call when it does and when it has ended. The page is there
 * long before the camera is, and the camera starts afresh with a page that is come back to, which was only hidden.
 */
export function useCameraRuns(): [runs: boolean, seen: () => void, ended: () => void] {
  const [runs, setRuns] = useState(false);
  const ended = useCallback(() => setRuns(false), []);
  useEffect(() => ended, [ended]);
  useBroughtBack(ended);
  return [runs, useCallback(() => setRuns(true), []), ended];
}
