"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import { shortcutFor } from "@/lib/shortcuts";

/**
 * Listens for single-key shortcuts while the page is shown. `keys` maps names
 * from `shortcutFor` to what they do; leave one undefined while it does nothing.
 */
export function useShortcuts(keys: Record<string, (() => void) | undefined>) {
  const latest = useRef(keys);
  // In a layout effect, so a key never does what the previous screen offered.
  useLayoutEffect(() => {
    latest.current = keys;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const name = shortcutFor(e);
      if (name === null || !Object.hasOwn(latest.current, name)) return;
      e.preventDefault(); // Space would scroll the page, also while it has nothing to do
      latest.current[name]?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
