"use client";

import { useEffect, useState } from "react";

import { CameraWaits } from "@/components/camera/Camera";
import { Translator } from "@/components/translate/Translator";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, SignInPrompt } from "@/components/ui/States";
import { useAhead } from "@/hooks/useAhead";
import { useSession } from "@/hooks/useSession";

/**
 * The translator, for who is signed in. Nothing is translated for anyone else, so the camera is not asked for either.
 *
 * `session`: whether the browser has a session, as the page's HTML knows it. It may be over, so until the server has
 * said who it is there is all of the page to read, and neither camera nor connection.
 */
export function LiveTranslator({ session }: { session: Promise<boolean> }) {
  const ahead = useAhead(session);
  const { me, openedFor, failed } = useSession();
  // Once open it stays, with its sentences, also while the header asks again.
  const [open, setOpen] = useState(false);
  // When it cannot be found out who is signed in, the translator's own connection may still tell.
  if (!open && (openedFor !== null || failed)) setOpen(true);
  const waits = !open && me === undefined && ahead === true;
  useEffect(() => {
    // Only the code. If it does not come, the camera's own view asks again and says so.
    if (waits) import("@/components/camera/CameraTracker").catch(() => {});
  }, [waits]);
  if (open || waits) {
    return (
      <CameraWaits value={waits}>
        <Translator />
      </CameraWaits>
    );
  }
  return (
    <Shell back="/" backLabel="Lessons" title="Translate">
      {me === undefined ? <LoadingBlock lines={5} /> : <SignInPrompt to="translate" />}
    </Shell>
  );
}
