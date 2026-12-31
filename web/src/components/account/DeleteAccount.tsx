"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Field, Input } from "@/components/ui/Field";
import { IconTrash } from "@/components/ui/Icons";
import { actingAs, isOtherUser, problem, request } from "@/lib/request";
import { SIGNED_IN_BEFORE, storedFlag } from "@/lib/storedFlag";

const WORD = "delete";

/** Resolves with what to say when it did not work, or null when the account is gone. */
async function deleteAccount(userId: number): Promise<string | null> {
  let trouble = "The aSigner server has a problem right now.";
  try {
    // Asked again once the account is gone, the server says that it is.
    const { ok, status } = await request("/api/me", { method: "DELETE", headers: actingAs(userId) });
    if (ok) return null;
    if (status === 401)
      return "You are signed out, so this did nothing. Sign in again to delete your account. If it was gone already, you will find a new, empty one.";
  } catch (error) {
    if (isOtherUser(error)) return `${problem(error)} Nothing was deleted. Reload the page to go on.`;
    trouble = problem(error);
  }
  // The proxy answers 500 as well when the server's answer was lost on the way.
  return `${trouble} Your account may or may not have been deleted. Trying again does no harm.`;
}

/** Asks before it does anything, and does it only once the word is typed. */
export function DeleteAccount({ userId }: { userId: number }) {
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const open = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  // Focus follows the question: to the safe answer when it appears, back when it goes.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current) open.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  // The field, if that was where Enter was pressed, was disabled meanwhile, which takes the focus from it.
  useEffect(() => {
    if (failed) confirm.current?.focus();
  }, [failed]);

  // Leaving the page only hides it. The question is not to be half answered on coming back.
  useEffect(
    () => () => {
      wasAsking.current = false;
      setAsking(false);
      setTyped("");
      setFailed(null);
    },
    [],
  );

  function cancel() {
    if (busy) return;
    setAsking(false);
    setTyped("");
    setFailed(null);
  }

  const agreed = typed.trim().toLowerCase() === WORD;

  async function submit() {
    if (!agreed || busy) return;
    setBusy(true);
    setFailed(null);
    const trouble = await deleteAccount(userId);
    if (trouble === null) {
      storedFlag(SIGNED_IN_BEFORE, false).set(false); // there is no progress left to go on with
      // A full page load, so that nothing personal stays on screen or in the pages kept behind it.
      window.location.replace("/account?deleted");
      return;
    }
    setBusy(false);
    setFailed(trouble);
  }

  if (!asking) {
    return (
      <>
        <p className="text-sm">
          This removes your profile, practice, translations and recorded clips. A sign model that was already trained with
          your clips stays as it is.
        </p>
        <Button
          ref={open}
          variant="danger-ghost"
          icon={<IconTrash size={18} />}
          onClick={() => setAsking(true)}
          className="-ml-4 self-start"
        >
          Delete my account…
        </Button>
      </>
    );
  }
  return (
    <form
      aria-labelledby="delete-question"
      aria-describedby="delete-consequence"
      className="flex flex-col items-start gap-4 rounded-control border border-danger-line bg-danger-soft p-4"
      onKeyDown={(e) => e.key === "Escape" && cancel()}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-1">
        <h3 id="delete-question" className="font-semibold text-foreground">
          Delete your account for good?
        </h3>
        <p id="delete-consequence" className="text-sm text-foreground">
          This cannot be undone. If you want a copy of your data, download it first.
        </p>
      </div>
      <Button ref={keep} onClick={cancel} disabled={busy}>
        Keep my account
      </Button>
      <Field label={`Type “${WORD}” to confirm`} className="w-full max-w-xs">
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={busy}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      {failed && (
        <Callout tone="danger" role="alert" className="bg-surface">
          {failed}
        </Callout>
      )}
      <Button ref={confirm} type="submit" variant="danger" loading={busy} disabled={!agreed}>
        Delete my account for good
      </Button>
    </form>
  );
}
