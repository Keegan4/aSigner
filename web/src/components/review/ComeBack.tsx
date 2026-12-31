"use client";

import { TextLink } from "@/components/ui/Button";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Progress } from "@/lib/api";
import { comeBack } from "@/lib/review";

/**
 * What is due now, or else when to come back, asked for at the end of a session, which has changed it. Nothing if
 * that cannot be had. `link`: to the review, for where that is another page.
 */
export function ComeBack({ link = false }: { link?: boolean }) {
  const { state } = useLoad(() => getJson<Progress>("/api/progress"), { fresh: () => true });
  if (state.status !== "ready" || !state.data) return null;
  const due = state.data.signs.filter((s) => s.due).length;
  if (due > 0) {
    return (
      <p className="text-center text-sm text-muted">
        {due} {due === 1 ? "sign is" : "signs are"} due for review now.
        {link && (
          <>
            {" "}
            <TextLink href="/review">Start review</TextLink>
          </>
        )}
      </p>
    );
  }
  const text = comeBack(state.data);
  return text ? <p className="text-center text-sm text-muted">{text}</p> : null;
}
