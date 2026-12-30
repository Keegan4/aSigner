"use client";

import { useParams, useSearchParams } from "next/navigation";

import { PracticeLayout } from "@/components/practice/PracticeLayout";
import { PracticeSession } from "@/components/practice/PracticeSession";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { IconArrowRight } from "@/components/ui/Icons";
import { LessonFallback, Shell } from "@/components/ui/Shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { SignInPrompt } from "@/components/ui/States";
import { useLessonAhead } from "@/hooks/useLesson";
import { canScore } from "@/lib/guided";
import type { LessonAhead } from "@/lib/lessonsAhead";
import { MOCK_PRACTICE } from "@/lib/practice";

/** `ahead`: the lesson as it is in the HTML, until the browser has asked for itself. */
export function PracticeView({ ahead }: { ahead: Promise<LessonAhead | null> }) {
  const { slug } = useParams<{ slug: string }>();
  const wanted = Number(useSearchParams().get("sign"));
  const state = useLessonAhead(slug, ahead, { stay: true }); // with the last result
  if (state.status !== "ready" && state.status !== "ahead") return <LessonFallback state={state} />;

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
    lesson.signs.findIndex((s) => s.id === wanted),
  );
  const sign = lesson.signs[index];
  // The next one that can be scored, back to the first after the last; this one itself when it is the only one.
  const next = [...lesson.signs.slice(index + 1), ...lesson.signs.slice(0, index + 1)].find(canScore);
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
            <Select
              value={sign.id}
              onChange={(e) => pick(Number(e.target.value))}
              // A sign picked before the page's code is there would be shown and not practised.
              disabled={state.status === "ahead"}
            >
              {lesson.signs.map((s) => (
                <option key={s.id} value={s.id}>
                  {canScore(s) ? s.gloss : `${s.gloss} (not scored yet)`}
                </option>
              ))}
            </Select>
          </Field>
        }
      >
        {!canScore(sign) ? (
          // Said before anyone makes the sign to a camera for nothing.
          <Callout
            tone="warning"
            title="This sign cannot be scored yet"
            actions={
              next && (
                <Button
                  variant="primary"
                  onClick={(e) => {
                    e.currentTarget.closest("main")?.focus(); // the button goes with this sign
                    pick(next.id);
                  }}
                  iconAfter={<IconArrowRight size={18} />}
                >
                  Practise {next.gloss}
                </Button>
              )
            }
          >
            The sign model has not learnt it.
          </Callout>
        ) : state.status === "ahead" && state.session ? (
          <CameraToCome />
        ) : state.status === "ready" && (state.progress || MOCK_PRACTICE) ? (
          <PracticeSession
            sign={sign}
            offerPair
            signBank={sign.sign_bank_url}
            next={
              next && next !== sign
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

/** The place of the camera and of what is below it, until it is known who is signed in: the camera is asked for only then. */
function CameraToCome() {
  return (
    <div role="status" className="flex flex-col gap-4">
      <span className="sr-only">Loading…</span>
      <Skeleton className="mx-auto aspect-[4/3] w-full max-w-[max(20rem,calc((100svh-14rem)*4/3))] rounded-card" />
      <Skeleton className="h-48 rounded-card sm:h-32" />
    </div>
  );
}
