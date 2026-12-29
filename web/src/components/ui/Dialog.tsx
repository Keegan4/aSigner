"use client";

import { type ReactNode, type RefObject, useEffect } from "react";

import { cn } from "@/lib/cn";

/**
 * What has the whole screen's attention until it is closed. The browser keeps the focus inside,
 * leaves the rest of the page alone and closes it with Esc or a phone's back gesture. Mount it to
 * open it. It closes when the page is left, which only hides that.
 */
export function Dialog({
  ref,
  labelledBy,
  from,
  onClose,
  className,
  children,
}: {
  /** To close it with, as `ref.current?.close()`; a button in a `<form method="dialog">` does so too. */
  ref: RefObject<HTMLDialogElement | null>;
  /** The id of its heading. */
  labelledBy: string;
  /** The button that opened it, which gets the focus back. Safari would not do that by itself. */
  from: RefObject<HTMLElement | null>;
  /** Called once it has closed, to take it away. */
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, [ref]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onClose={(event) => {
        if (event.currentTarget.open) return; // opened again since, as React does in development
        onClose();
        from.current?.focus();
      }}
      className={cn("overscroll-contain bg-surface text-foreground backdrop:bg-black/60", className)}
    >
      {children}
    </dialog>
  );
}
