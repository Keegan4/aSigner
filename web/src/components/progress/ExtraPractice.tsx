"use client";

import { useState } from "react";

import { SignSession } from "@/components/practice/SignSession";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconChart } from "@/components/ui/Icons";
import { getJson, type Lesson } from "@/lib/api";
import { hardestQueue, loadRecent, whyNone } from "@/lib/recent";

/** `onNone` is told why there is nothing to go through. */
async function load(onNone: (why: string) => void) {
  const recent = await loadRecent();
  if (!recent) return null;
  const slugs = [...new Set(recent.lowest.map((s) => s.category))];
  const lessons = await Promise.all(slugs.map((slug) => getJson<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`)));
  onNone(
    recent.lowest.length > 0 ? "The installed sign model cannot score the signs recognised least often." : whyNone(recent),
  );
  return hardestQueue(recent, lessons.filter((l) => l !== null));
}

/** One session over the signs recognised least often lately, due or not. */
export function ExtraPractice() {
  const [why, setWhy] = useState("");
  return (
    <SignSession
      name="Extra practice"
      back="/progress"
      backLabel="Your progress"
      load={() => load(setWhy)}
      signIn="practise the signs recognised least often"
      extra
      header={() => (
        <p className="text-sm text-muted">
          The signs recognised least often lately. One that is not due keeps its mastery and review date, however it goes
          here.
        </p>
      )}
      empty={
        <EmptyState
          icon={<IconChart size={24} />}
          title="No signs to pick out for now."
          actions={
            <ButtonLink href="/" variant="primary">
              Browse lessons
            </ButtonLink>
          }
        >
          {why}
        </EmptyState>
      }
    />
  );
}
