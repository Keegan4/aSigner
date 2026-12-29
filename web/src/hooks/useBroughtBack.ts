"use client";

import { useEffect, useEffectEvent } from "react";

/**
 * Runs `then` when the browser shows this page again out of its back/forward cache: everything is as it
 * was left, except that Safari has ended the camera, without a word, and that time has passed. Moving
 * about inside the app is something else, and mounts the effects again.
 */
export function useBroughtBack(then: () => void) {
  const latest = useEffectEvent(then);
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => e.persisted && latest();
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, []);
}
