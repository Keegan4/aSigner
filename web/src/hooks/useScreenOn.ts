"use client";

import { useEffect } from "react";

/** Keeps a phone from dimming and locking its screen, and with it the camera, while nobody touches it. */
export function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    // Not every browser can, and one may refuse, as when the battery is low. The browser lets go by itself when the page is hidden.
    const lock = navigator.wakeLock?.request("screen").catch(() => null);
    return () => void lock?.then((held) => held?.release());
  }, [on]);
}
