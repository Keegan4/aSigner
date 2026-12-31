"use client";

import { useCallback, useEffect, useRef } from "react";

import { visibleMain } from "@/lib/focusMain";

/**
 * Keeps the keyboard's place in a list when what had the focus is about to go, or more is loaded.
 * The function it gives back takes a selector for what is to have the focus once `list` has
 * changed; where nothing fits it, or for null, that is the page.
 */
export function useFocusAfter(list: unknown): (selector: string | null) => void {
  const wanted = useRef<string | null>(undefined);
  useEffect(() => {
    const selector = wanted.current;
    if (selector === undefined) return;
    wanted.current = undefined;
    const main = visibleMain();
    ((selector && main?.querySelector<HTMLElement>(selector)) || main)?.focus();
  }, [list]);
  return useCallback((selector) => {
    wanted.current = selector;
  }, []);
}
