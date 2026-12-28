"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { SomebodyElse } from "@/components/ui/States";
import { getJson, type Me } from "@/lib/api";
import { actingAs, problem, RequestError } from "@/lib/request";

/**
 * A form, so that the browser saves the answer as it arrives, however long it is, and the
 * server is still told whose data the page means: a link has no place for that but its address.
 */
export function DownloadData({ userId }: { userId: number }) {
  const form = useRef<HTMLFormElement>(null);
  const [asking, setAsking] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const visit = useRef(0);

  // Leaving the page only hides it, and by the time it is come back to this may be over. It is loaded
  // afresh then, so what was asked before is not answered on it either.
  useEffect(
    () => () => {
      visit.current++;
      setReplaced(false);
      setFailed(null);
    },
    [],
  );

  async function download() {
    const here = form.current; // null once the page is left, which is no reason not to save the file
    const mine = visit.current;
    const say = (tell: () => void) => mine === visit.current && tell();
    setAsking(true);
    setReplaced(false);
    setFailed(null);
    try {
      // Asked first, because the browser would leave the page for the text of a refusal.
      if (await getJson<Me>("/api/me", { headers: actingAs(userId) })) here?.submit();
      else say(() => setFailed("You are signed out. Sign in again to download your data."));
    } catch (error) {
      say(() => {
        if (error instanceof RequestError && error.status === 409) setReplaced(true);
        else setFailed(problem(error));
      });
    }
    setAsking(false);
  }

  return (
    <>
      <form
        ref={form}
        method="post"
        action="/api/me/export"
        className="self-start"
        onSubmit={(e) => {
          e.preventDefault();
          void download();
        }}
      >
        <input type="hidden" name="user" value={userId} />
        <Button type="submit" loading={asking}>
          Download my data
        </Button>
      </form>
      {replaced ? (
        <SomebodyElse />
      ) : (
        failed && (
          <Callout tone="danger" role="alert">
            {failed}
          </Callout>
        )
      )}
    </>
  );
}
