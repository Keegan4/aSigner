"use client";

import { useEffect, useRef, useState } from "react";

import { CorrectSentence } from "@/components/translate/CorrectSentence";
import { LargeSentence } from "@/components/translate/LargeSentence";
import { Button, type ButtonSize, type ButtonVariant } from "@/components/ui/Button";
import { IconLarge, IconPencil } from "@/components/ui/Icons";
import type { Translation } from "@/lib/api";
import { shownText } from "@/lib/translation";

/**
 * To show a finished sentence to somebody in very large letters, and to correct it. What is opened
 * keeps the sentence it was opened with, also when a newer one takes its place here.
 */
export function SentenceActions({
  translation,
  user,
  size = "sm",
  variant = "ghost",
  onAway,
  onCorrected,
}: {
  translation: Translation;
  /** Whose sentence it is. */
  user: number;
  size?: ButtonSize;
  variant?: ButtonVariant;
  /** Whether either is open. Not a new function each time. */
  onAway?: (away: boolean) => void;
  onCorrected: (translation: Translation) => void;
}) {
  const [open, setOpen] = useState<{ what: "large" | "correct"; translation: Translation } | null>(null);
  const large = useRef<HTMLButtonElement>(null);
  const correct = useRef<HTMLButtonElement>(null);
  const text = shownText(translation);

  // Not from the handlers, as these buttons may go, with what is open, when the connection is refused.
  const away = open !== null;
  useEffect(() => {
    if (!away) return;
    onAway?.(true);
    return () => onAway?.(false);
  }, [away, onAway]);

  const show = (what: "large" | "correct") => setOpen({ what, translation });
  const close = () => setOpen(null);

  return (
    <>
      <Button
        ref={large}
        size={size}
        variant={variant}
        icon={<IconLarge size={16} />}
        onClick={() => show("large")}
        aria-label={`Show large: ${text}`}
      >
        Show large
      </Button>
      <Button
        ref={correct}
        size={size}
        variant={variant}
        icon={<IconPencil size={16} />}
        onClick={() => show("correct")}
        aria-label={`Correct: ${text}`}
      >
        Correct
      </Button>
      {open?.what === "large" && <LargeSentence translation={open.translation} live={!!onAway} from={large} onClose={close} />}
      {open?.what === "correct" && (
        <CorrectSentence translation={open.translation} user={user} from={correct} onCorrected={onCorrected} onClose={close} />
      )}
    </>
  );
}
