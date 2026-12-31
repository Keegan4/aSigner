"use client";

import Link from "next/link";
import { useRef, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Card, cardLinkCover } from "@/components/ui/Card";
import { Field, SearchInput } from "@/components/ui/Field";
import { Mastery } from "@/components/ui/Shell";
import { Announced, ServerUnreachable } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Progress } from "@/lib/api";
import { findSigns, type SignIndex } from "@/lib/findSigns";
import { canScore } from "@/lib/guided";
import { practiceHref } from "@/lib/links";

/** Finds a sign by its name, in whichever lesson it is. The names are asked for once the field is used. */
export function FindSign({ progress }: { progress: Progress | null }) {
  const [used, setUsed] = useState(false);
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className="flex flex-col gap-4">
      <Field label="Find a sign" className="sm:max-w-sm">
        <SearchInput
          value={typed}
          onFocus={() => setUsed(true)}
          onChange={(e) => {
            setUsed(true);
            setTyped(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            // On a phone what was found is below the screen or under the keyboard, which goes with the focus.
            e.preventDefault(); // or the link it goes to would take this key too
            box.current?.querySelector("a")?.focus();
          }}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
        />
      </Field>
      {used && <Found typed={typed.trim()} progress={progress} />}
    </div>
  );
}

function Found({ typed, progress }: { typed: string; progress: Progress | null }) {
  const { state, retry } = useLoad(() => getJson<SignIndex>("/api/signs"), { keep: (index) => index !== null });
  const found = state.status === "ready" && state.data ? findSigns(state.data, typed) : [];
  const mine = new Map(progress?.signs.map((s) => [s.sign_id, s]));
  return (
    <>
      <Announced>
        {typed && state.status !== "error" && (
          <p className="text-sm break-words text-muted">
            {state.status === "loading"
              ? "Loading the signs…"
              : found.length === 0
                ? `No sign matches “${typed}”.`
                : `${found.length} ${found.length === 1 ? "sign matches" : "signs match"} “${typed}”.`}
          </p>
        )}
      </Announced>
      {typed && state.status === "error" && <ServerUnreachable message={state.message} onRetry={retry} />}
      {found.length > 0 && (
        <ul aria-label="Signs found" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {found.map((sign) => {
            const known = mine.get(sign.id);
            return (
              <Card as="li" key={sign.id} interactive padding="sm" className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  {/* Not fetched ahead: every letter typed would ask for the pages of all it finds. */}
                  <Link
                    href={practiceHref(sign)}
                    prefetch={false}
                    className={`font-mono text-lg font-semibold break-all ${cardLinkCover}`}
                  >
                    {sign.gloss}
                  </Link>
                  {progress && known && <Mastery named level={known.mastery} max={progress.max_mastery} />}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                  <span className="mr-auto">{sign.lessonTitle}</span>
                  {known?.due && <Badge tone="warning">Due for review</Badge>}
                  {!canScore(sign) && <span>Not scored yet</span>}
                </div>
              </Card>
            );
          })}
        </ul>
      )}
    </>
  );
}
