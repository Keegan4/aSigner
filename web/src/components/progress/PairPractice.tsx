"use client";

import { useParams } from "next/navigation";

import { SignSession } from "@/components/practice/SignSession";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconInfo } from "@/components/ui/Icons";
import { getJson, type Progress } from "@/lib/api";
import type { SignIndex } from "@/lib/findSigns";
import { inTurn, lessonsOf, pairOf } from "@/lib/pair";
import { loadLessons } from "@/lib/review";

async function load(signs: string) {
  const [progress, index] = await Promise.all([getJson<Progress>("/api/progress"), getJson<SignIndex>("/api/signs")]);
  if (!progress) return null; // signed out
  const pair = pairOf(signs);
  return inTurn(pair, await loadLessons(lessonsOf(pair, index ?? [])));
}

/** Two signs that were taken for each other, one after the other and then both again. */
export function PairPractice() {
  const { signs } = useParams<{ signs: string }>();
  return (
    <SignSession
      name="In turn"
      back="/progress"
      backLabel="Your progress"
      load={() => load(signs)}
      loadKey={signs}
      signIn="practise two signs in turn"
      extra
      header={({ queue }) =>
        // Not when going over some of them again.
        queue.length === 4 && (
          <p className="text-sm text-muted">
            {[...new Set(queue.map((sign) => sign.gloss))].join(" and ")}, twice each. One that is not due keeps its mastery and review date,
            however it goes here.
          </p>
        )
      }
      empty={
        <EmptyState
          icon={<IconInfo size={24} />}
          title="These signs cannot be practised in turn."
          actions={
            <ButtonLink href="/progress" variant="primary">
              Your progress
            </ButtonLink>
          }
        >
          The sign model has to know both of them.
        </EmptyState>
      }
    />
  );
}
