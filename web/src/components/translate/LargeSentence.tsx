"use client";

import { type RefObject, useId, useRef } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { GlossTokens } from "@/components/ui/Gloss";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import type { Translation } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fillingSize, shownText, writtenAround } from "@/lib/translation";

/**
 * One sentence, as large as the screen lets it be, for whoever is being signed to: they may not
 * know the app, so it says there what the words are worth. For somebody across the table it can be
 * turned upside down, apart from the buttons, which stay with whoever holds the phone.
 */
export function LargeSentence({
  translation,
  live = false,
  from,
  onClose,
}: {
  translation: Translation;
  /** The camera is on behind it. */
  live?: boolean;
  from: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [turned, setTurned] = useStoredFlag("sentence-turned", false);
  const text = shownText(translation);
  return (
    <Dialog ref={dialog} labelledBy={id} from={from} onClose={onClose} className="m-0 h-dvh max-h-none w-screen max-w-none">
      <div className="flex min-h-full flex-col">
        <div className={cn("flex grow flex-col justify-center gap-6 px-[4vw] py-6", turned && "rotate-180")}>
          <h2
            id={id}
            style={{ fontSize: fillingSize(text) }}
            className="my-auto text-center leading-[1.1] font-semibold tracking-tight wrap-anywhere"
          >
            {text}
          </h2>
          <div className="mx-auto flex max-w-2xl flex-col items-center gap-2 text-center text-sm text-muted sm:text-base">
            <p>
              {translation.corrected
                ? "This sentence was corrected by hand."
                : "Read from signing by a student project. It is often wrong, so ask if it makes no sense."}
            </p>
            <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              Signs read: <GlossTokens glosses={translation.glosses} size="sm" />
            </p>
            {!translation.corrected && writtenAround(translation) && (
              <p>A language model wrote the sentence around these signs. The other words were not signed.</p>
            )}
          </div>
        </div>
        <form
          method="dialog"
          className="sticky bottom-0 flex flex-wrap justify-center gap-3 border-t border-line bg-surface px-4 py-3"
        >
          <Button aria-pressed={turned} onClick={() => setTurned(!turned)}>
            Turn upside down
          </Button>
          <Button type="submit" variant="primary" autoFocus>
            Close
          </Button>
          {live && <p className="basis-full text-center text-xs text-muted">No signs are read while this is open.</p>}
        </form>
      </div>
    </Dialog>
  );
}
