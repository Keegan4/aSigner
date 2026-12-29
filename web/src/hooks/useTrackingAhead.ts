"use client";

import { useEffect } from "react";

import { fetchTrackingAhead } from "@/lib/trackingAhead";

/** So that the page itself comes first, and whoever goes straight on is not in for more than the camera page asks for. */
const SETTLE_MS = 1000;

/**
 * For a page whose main button leads to the camera: fetches the hand tracker while the page is
 * shown and `when` holds, starting once the page has loaded. Only for whoever can go on to the
 * camera: signed in, or with a code for the training page.
 */
export function useTrackingAhead(when: boolean) {
  useEffect(() => {
    if (!when) return;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      timer = setTimeout(() => {
        stop = fetchTrackingAhead();
      }, SETTLE_MS);
    };
    if (document.readyState === "complete") settle();
    else window.addEventListener("load", settle, { once: true });
    return () => {
      window.removeEventListener("load", settle);
      clearTimeout(timer);
      stop?.();
    };
  }, [when]);
}
