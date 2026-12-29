"use client";

import { useSyncExternalStore } from "react";

import { storedFlag } from "@/lib/storedFlag";

/**
 * An on/off setting that is remembered across visits. The prerendered page
 * shows `fallback`; the saved value takes over as the page becomes interactive.
 */
export function useStoredFlag(name: string, fallback: boolean): [boolean, (on: boolean) => void] {
  const flag = storedFlag(name, fallback);
  return [useSyncExternalStore(flag.subscribe, flag.get, () => fallback), flag.set];
}
