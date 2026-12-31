"use client";

import { useEffect, useRef } from "react";

import { visibleMain } from "@/lib/focusMain";

/**
 * Keeps the keyboard's place when a page moves on to its next step: the button
 * that was pressed is gone or disabled by then, and focus with it. Give the returned ref to
 * the line that says where the reader is now, with `tabIndex={-1}`; without one the page
 * gets the focus. Focus that is still somewhere is left alone.
 */
export function useStepFocus<T extends HTMLElement>(step: string | number) {
  const line = useRef<T>(null);
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step) return;
    last.current = step;
    const focused = document.activeElement;
    // A button that has just been disabled still has it, for the moment.
    if (focused === document.body || focused?.matches(":disabled")) (line.current ?? visibleMain())?.focus({ preventScroll: true });
  }, [step]);
  return line;
}
