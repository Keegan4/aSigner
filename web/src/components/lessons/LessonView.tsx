"use client";

import { useParams } from "next/navigation";

import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { IconArrowRight, IconHand, IconQuiz } from "@/components/ui/Icons";
import { Demo, LessonFallback, Mastery, Shell } from "@/components/ui/Shell";
import { SignInPrompt } from "@/components/ui/States";
import { useLesson } from "@/hooks/useLesson";
import { useTrackingAhead } from "@/hooks/useTrackingAhead";
import { canScore, nextSigns } from "@/lib/guided";
import { scoredLetters } from "@/lib/spelling";

export function LessonView() {
  const { slug } = useParams<{ slug: string }>();
  const state = useLesson(slug);
  // There is progress only for who is signed in, and without a sign the model knows no attempt is ever scored.
  useTrackingAhead(state.status === "ready" && state.progress !== null && state.lesson.signs.some((s) => s.can_score));
  if (state.status !== "ready") return <LessonFallback state={state} />;

  const { lesson, progress } = state;
  const bySign = new Map(progress?.signs.map((p) => [p.sign_id, p]));
  const todo = progress ? nextSigns(lesson, progress) : [];
  const begun = lesson.signs.some((s) => bySign.has(s.id));
  const letters = scoredLetters(lesson);
  const base = `/lessons/${encodeURIComponent(lesson.slug)}`;

  return (
    <Shell
      back="/"
      backLabel="Lessons"
      width="default"
      title={lesson.title}
      description={
        <>
          <p>{lesson.summary}</p>
          <p className="mt-1 text-sm">
            {lesson.signs.length} {lesson.signs.length === 1 ? "sign" : "signs"}
            {progress && ` · ${progress.signs.filter((p) => p.category === lesson.slug).length} practised`}
          </p>
        </>
      }
      actions={
        <>
          {todo.length > 0 && (
            <ButtonLink href={`${base}/learn`} variant="primary" iconAfter={<IconArrowRight size={18} />}>
              {begun ? "Continue" : "Start"}
            </ButtonLink>
          )}
          <ButtonLink
            href={`${base}/practice`}
            // Signed out, that is the button to sign in: nothing is scored without.
            variant={!progress || todo.length > 0 ? "secondary" : "primary"}
            icon={<IconHand size={18} />}
          >
            Practise this lesson
          </ButtonLink>
          <ButtonLink href={`${base}/quiz`} icon={<IconQuiz size={18} />}>
            Take a quiz
          </ButtonLink>
          {letters.size > 0 && <ButtonLink href={`${base}/spell`}>Spell a word</ButtonLink>}
        </>
      }
    >
      {!progress && <SignInPrompt to="practise and keep your progress" />}
      {progress && begun && todo.length === 0 && lesson.signs.some(canScore) && (
        <Callout tone="success">
          You have tried every sign here that can be scored. Each comes back for review when it is due.
        </Callout>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {lesson.signs.map((sign) => {
          const mine = bySign.get(sign.id);
          return (
            <Card as="li" key={sign.id} className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-mono text-2xl font-semibold tracking-tight break-all">{sign.gloss}</h2>
                {progress && <Mastery level={mine?.mastery ?? 0} max={progress.max_mastery} />}
              </div>
              <Demo path={sign.demo_path} gloss={sign.gloss} />
              <p className="text-sm text-muted">
                {sign.description ?? "Description awaiting review by an SgSL signer."}
              </p>
              <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <ButtonLink href={`${base}/practice?sign=${sign.id}`} size="sm" variant="secondary">
                  Practise<span className="sr-only"> {sign.gloss}</span>
                </ButtonLink>
                {!canScore(sign) && <span className="text-muted">Not scored yet</span>}
                {sign.sign_bank_url && (
                  <TextLink href={sign.sign_bank_url} external>
                    SgSL Sign Bank entry
                  </TextLink>
                )}
              </div>
            </Card>
          );
        })}
      </ul>
    </Shell>
  );
}
