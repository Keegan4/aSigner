"use client";

import { type RefObject, type SyntheticEvent, useId, useRef, useState } from "react";

import { SignsRead } from "@/components/translate/SignsRead";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input } from "@/components/ui/Field";
import { SomebodyElse } from "@/components/ui/States";
import type { Translation } from "@/lib/api";
import { actingAs, isOtherUser, problem, request } from "@/lib/request";
import { shownText } from "@/lib/translation";

/** MAX_SENTENCE_CHARS in server/app/services/sentence.py. */
const MOST = 500;

/** The last thing asked for each translation. One given up by closing this may be answered after the next. */
const asked = new Map<number, symbol>();

/** Why the server did not keep it. */
const REFUSED: Record<number, string> = {
  401: "You are signed out. Sign in again to correct this sentence.",
  404: "This sentence has been deleted.",
  405: "The aSigner server is older than this page and cannot keep corrections yet.",
};

/** Asks for what was meant. The signs read and the sentence written for them stay beside it. */
export function CorrectSentence({
  translation,
  user,
  from,
  onCorrected,
  onClose,
}: {
  translation: Translation;
  user: number;
  from: RefObject<HTMLElement | null>;
  onCorrected: (translation: Translation) => void;
  onClose: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [words, setWords] = useState(shownText(translation));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [otherUser, setOtherUser] = useState(false);

  async function keep(corrected: string | null) {
    setBusy(true);
    setError(null);
    const mine = Symbol();
    asked.set(translation.id, mine);
    try {
      const answer = await request(`/api/translations/${translation.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...actingAs(user) },
        body: JSON.stringify({ corrected }),
      });
      if (answer.ok) {
        if (asked.get(translation.id) === mine) onCorrected(answer.json<Translation>());
        return dialog.current?.close();
      }
      setError(REFUSED[answer.status] ?? "The correction could not be saved. Try again.");
    } catch (e) {
      if (isOtherUser(e)) setOtherUser(true);
      else setError(`${problem(e)} The correction may not have been saved. Try again.`);
    }
    setBusy(false);
  }

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (busy) return;
    if (words.trim()) void keep(words);
    else setError("Write what was meant.");
  }

  return (
    <Dialog
      ref={dialog}
      labelledBy={id}
      from={from}
      onClose={onClose}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-card border border-line p-5 shadow-raised"
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <h2 id={id} className="text-lg font-semibold">
          Correct this sentence
        </h2>
        <SignsRead translation={{ ...translation, corrected: null }} />
        {otherUser ? (
          <SomebodyElse />
        ) : (
          <Field
            label="What was meant"
            hint="Saved beside the signs that were read. The app does not learn from it."
            error={error}
          >
            <Input value={words} maxLength={MOST} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setWords(e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap gap-3">
          {!otherUser && (
            <Button type="submit" variant="primary" loading={busy}>
              Save
            </Button>
          )}
          <Button onClick={() => dialog.current?.close()}>Cancel</Button>
          {translation.corrected && !otherUser && (
            <Button variant="ghost" onClick={() => !busy && keep(null)}>
              Undo the correction
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
