"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";

import { PracticeSession } from "@/components/practice/PracticeSession";
import { TargetSign } from "@/components/practice/TargetSign";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { LessonFallback, Shell } from "@/components/ui/Shell";
import { useLesson } from "@/hooks/useLesson";

export function PracticeView() {
  const { slug } = useParams<{ slug: string }>();
  const wanted = Number(useSearchParams().get("sign"));
  const state = useLesson(slug);
  const [picked, setPicked] = useState<number | null>(null);
  if (state.status !== "ready") return <LessonFallback status={state.status} />;

  const { lesson } = state;
  const back = `/lessons/${encodeURIComponent(lesson.slug)}`;
  if (lesson.signs.length === 0) {
    return (
      <Shell back={back} backLabel="Back to lesson" title={lesson.title}>
        <EmptyState title="This lesson has no signs yet." />
      </Shell>
    );
  }
  const index = Math.max(
    0,
    lesson.signs.findIndex((s) => s.id === (picked ?? wanted)),
  );
  const sign = lesson.signs[index];
  const next = lesson.signs[(index + 1) % lesson.signs.length];

  return (
    <Shell
      back={back}
      backLabel="Back to lesson"
      width="default"
      eyebrow={lesson.title}
      title={`Practise: ${sign.gloss}`}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
        <TargetSign
          sign={sign}
          picker={
            <Field label="Sign">
              <Select value={sign.id} onChange={(e) => setPicked(Number(e.target.value))}>
                {lesson.signs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.gloss}
                  </option>
                ))}
              </Select>
            </Field>
          }
        />
        <PracticeSession
          sign={sign}
          next={
            lesson.signs.length > 1
              ? { label: `Next: ${next.gloss}`, go: () => setPicked(next.id) }
              : undefined
          }
        />
      </div>
    </Shell>
  );
}
