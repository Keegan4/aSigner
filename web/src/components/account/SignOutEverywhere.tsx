"use client";

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Failed, type Failure } from "@/components/ui/States";
import { actingAs, isOtherUser, problem, request } from "@/lib/request";
import { SIGNED_IN_LATELY, storedFlag } from "@/lib/storedFlag";

const UNSURE = "You may still be signed in. Trying again does no harm.";

/** For somebody who left a browser signed in elsewhere. Asks nothing first, because signing in again undoes it. */
export function SignOutEverywhere({ userId }: { userId: number }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);

  async function signOut() {
    setBusy(true);
    setFailed(null);
    try {
      const { ok, status } = await request("/api/auth/logout-everywhere", { method: "POST", headers: actingAs(userId) });
      // 401: it was done already, and only the answer was lost, or it was done in another browser.
      if (ok || status === 401) {
        storedFlag(SIGNED_IN_LATELY, false).set(false);
        window.location.assign(new URL("/", window.location.href)); // as in useSession, so that nothing personal stays
        return;
      }
      setFailed({ text: `The aSigner server has a problem right now. ${UNSURE}` });
    } catch (error) {
      setFailed({ text: `${problem(error)} ${UNSURE}`, otherUser: isOtherUser(error) });
    }
    setBusy(false);
  }

  return (
    <>
      <Button loading={busy} onClick={signOut} className="self-start">
        Sign out everywhere
      </Button>
      {failed && <Failed {...failed} />}
    </>
  );
}
