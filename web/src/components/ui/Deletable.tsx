"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { IconTrash } from "@/components/ui/Icons";

/**
 * A delete button that asks once more in its own place before it does anything,
 * with the focus on "Cancel". `children` are what else can be done with the
 * thing; the question takes their place too.
 */
export function Deletable({
  name,
  text = "Delete",
  question = "Delete for good?",
  focusId,
  onDelete,
  children,
}: {
  /** What is deleted, for a screen reader: "translation: Hello." */
  name: string;
  text?: string;
  question?: string;
  /** Set as data-delete-id on the button, to move the focus there when a neighbour is deleted. */
  focusId?: string | number;
  /** Resolves true when it is gone, and this with it. If not, say so elsewhere. */
  onDelete: () => Promise<boolean>;
  children?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  // Focus follows the question: to "Cancel" when it appears, back to "Delete" when it goes.
  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      deleteButton.current?.focus();
    }
  }, [confirming]);

  const cancel = () => {
    returnFocus.current = true;
    setConfirming(false);
  };

  // Keyed so React mounts new buttons instead of restyling the old ones, which would fade the colours in.
  return confirming ? (
    <div
      key="confirm"
      role="group"
      aria-label="Confirm delete"
      className="flex flex-wrap items-center gap-2 rounded-control bg-danger-soft py-1 pr-1 pl-3 text-sm"
    >
      <span className="font-medium text-danger-fg">{question}</span>
      <Button
        size="sm"
        variant="danger"
        loading={busy}
        aria-label={`Yes, delete ${name}`}
        onClick={async () => {
          setBusy(true);
          if (await onDelete()) return;
          setBusy(false);
          cancel();
        }}
      >
        Delete
      </Button>
      <Button ref={cancelButton} size="sm" variant="ghost" onClick={cancel} disabled={busy}>
        Cancel
      </Button>
    </div>
  ) : (
    <div key="actions" className="flex flex-wrap items-center gap-1">
      {children}
      <Button
        ref={deleteButton}
        data-delete-id={focusId}
        size="sm"
        variant="danger-ghost"
        icon={<IconTrash size={16} />}
        onClick={() => setConfirming(true)}
        aria-label={`Delete ${name}`}
      >
        {text}
      </Button>
    </div>
  );
}
