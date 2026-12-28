"use client";

import { useParams, useSearchParams } from "next/navigation";

import { PracticeLayout } from "@/components/practice/PracticeLayout";
import { PracticeSession } from "@/components/practice/PracticeSession";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { LessonFallback, Shell } from "@/components/ui/Shell";
import { SignInPrompt } from "@/components/ui/States";
import { useLesson } from "@/hooks/useLesson";
import { MOCK_PRACTICE } from "@/lib/practice";

export function PracticeView() {
  const { slug } = useParams<{ slug: string }>();
  const wanted = Number(useSearchParams().get("sign"));
  const state = useLesson(slug, { stay: true }); // with the last result
  if (state.status !== "ready") return <LessonFallback state={state} />;

  const { lesson, progress } = state;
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
    lesson.signs.findIndex((s) => s.id === wanted),
  );
  const sign = lesson.signs[index];
  const next = lesson.signs[(index + 1) % lesson.signs.length];
  // Kept in the address alone: leaving the page only hides it, and a link to another sign must then show that one.
  const pick = (id: number) => window.history.replaceState(null, "", `?sign=${id}`);

  return (
    <Shell
      back={back}
      backLabel="Back to lesson"
      width="default"
      eyebrow={lesson.title}
      title={`Practise: ${sign.gloss}`}
    >
      <PracticeLayout
        sign={sign}
        picker={
          <Field label="Sign">
            <Select value={sign.id} onChange={(e) => pick(Number(e.target.value))}>
              {lesson.signs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.gloss}
                </option>
              ))}
            </Select>
          </Field>
        }
      >
        {progress || MOCK_PRACTICE ? (
          <PracticeSession
            sign={sign}
            next={
              lesson.signs.length > 1
                ? { label: `Next: ${next.gloss}`, go: () => pick(next.id) }
                : undefined
            }
          />
        ) : (
          // Nothing is scored signed out, so the camera is not asked for either.
          <SignInPrompt to="practise and keep your progress" />
        )}
      </PracticeLayout>
    </Shell>
  );
}
