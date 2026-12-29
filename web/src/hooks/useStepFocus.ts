"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps the keyboard's place when a page moves on to its next step: the button
 * that was pressed is gone by then, and focus with it. Give the returned ref to
 * the line that says where the reader is now, with `tabIndex={-1}`. Focus that
 * is still somewhere is left alone.
 */
export function useStepFocus<T extends HTMLElement>(step: string | number) {
  const line = useRef<T>(null);
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step) return;
    last.current = step;
    if (document.activeElement === document.body) line.current?.focus({ preventScroll: true });
  }, [step]);
  return line;
}
