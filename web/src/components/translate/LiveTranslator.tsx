"use client";

import { useState } from "react";

import { Translator } from "@/components/translate/Translator";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, SignInPrompt } from "@/components/ui/States";
import { useSession } from "@/hooks/useSession";

/** The translator, for who is signed in. Nothing is translated for anyone else, so the camera is not asked for either. */
export function LiveTranslator() {
  const { me, openedFor, failed } = useSession();
  // When it cannot be found out who is signed in, the translator's own connection may still tell.
  const opens = openedFor !== null || failed;
  // Once open it stays, with its sentences, also while the header asks again.
  const [open, setOpen] = useState(opens);
  if (opens && !open) setOpen(true);
  if (open || opens) return <Translator />;
  return (
    <Shell back="/" backLabel="Lessons" title="Translate">
      {me === undefined ? <LoadingBlock lines={5} /> : <SignInPrompt to="translate" />}
    </Shell>
  );
}
