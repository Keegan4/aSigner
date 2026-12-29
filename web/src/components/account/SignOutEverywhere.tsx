"use client";

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { SomebodyElse } from "@/components/ui/States";
import { actingAs, isOtherUser, problem, request } from "@/lib/request";

/** For somebody who left a browser signed in elsewhere. Asks nothing first, because signing in again undoes it. */
export function SignOutEverywhere({ userId }: { userId: number }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ why: string; otherUser: boolean } | null>(null);

  async function signOut() {
    setBusy(true);
    setFailed(null);
    try {
      const { ok, status } = await request("/api/auth/logout-everywhere", { method: "POST", headers: actingAs(userId) });
      // 401: it was done already, and only the answer was lost, or it was done in another browser.
      if (ok || status === 401) {
        window.location.assign(new URL("/", window.location.href)); // as in useSession, so that nothing personal stays
        return;
      }
      setFailed({ why: "The aSigner server has a problem right now.", otherUser: false });
    } catch (error) {
      setFailed({ why: problem(error), otherUser: isOtherUser(error) });
    }
    setBusy(false);
  }

  return (
    <>
      <Button loading={busy} onClick={signOut} className="self-start">
        Sign out everywhere
      </Button>
      {failed &&
        (failed.otherUser ? (
          <SomebodyElse />
        ) : (
          <Callout tone="danger" role="alert">
            {failed.why} You may still be signed in. Trying again does no harm.
          </Callout>
        ))}
    </>
  );
}
