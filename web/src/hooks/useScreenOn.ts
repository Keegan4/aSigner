"use client";

import { useEffect } from "react";

/** Keeps a phone from dimming and locking its screen, and with it the camera, while nobody touches it. */
export function useScreenOn(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let lock: Promise<WakeLockSentinel | null> | undefined;
    // Not every browser can, and one may refuse, as when the battery is low. The browser lets go by itself when the page is hidden.
    const hold = () => {
      if (document.visibilityState === "visible") lock = navigator.wakeLock?.request("screen").catch(() => null);
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      void lock?.then((held) => held?.release());
    };
  }, [on]);
}
