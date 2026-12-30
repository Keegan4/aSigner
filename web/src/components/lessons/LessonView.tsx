"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, useEffect } from "react";

import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card, cardLinkCover } from "@/components/ui/Card";
import { IconArrowRight, IconHand, IconQuiz } from "@/components/ui/Icons";
import { Demo, LessonFallback, Mastery, Shell } from "@/components/ui/Shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { SignInPrompt } from "@/components/ui/States";
import { useLessonAhead } from "@/hooks/useLesson";
import { useTrackingAhead } from "@/hooks/useTrackingAhead";
import { cn } from "@/lib/cn";
import { canScore, nextSigns } from "@/lib/guided";
import type { LessonAhead } from "@/lib/lessonsAhead";
import { scoredLetters } from "@/lib/spelling";

/** `ahead`: the lesson as it is in the HTML, until the browser has asked for itself. */
export function LessonView({ ahead }: { ahead: Promise<LessonAhead | null> }) {
  const { slug } = useParams<{ slug: string }>();
  const state = useLessonAhead(slug, ahead);
  // There is progress only for who is signed in, and without a sign the model knows no attempt is ever scored.
  useTrackingAhead(state.status === "ready" && state.progress !== null && state.lesson.signs.some((s) => s.can_score));
  // Home's "Start with …" leads here, where a newcomer can look first. Signing in comes back to the same address, and
  // then nobody is to press "Start" again.
  const start = useSearchParams().has("start");
  const router = useRouter();
  const go = start && state.status === "ready" && state.progress && nextSigns(state.lesson, state.progress).length > 0;
  useEffect(() => {
    if (go) router.replace(`/lessons/${encodeURIComponent(slug)}/learn`);
  }, [go, router, slug]);
  if (state.status !== "ready" && state.status !== "ahead") return <LessonFallback state={state} />;

  const { lesson } = state;
  const progress = state.status === "ready" ? state.progress : null;
  const signedIn = state.status === "ready" ? progress !== null : state.session;
  const bySign = new Map(progress?.signs.map((p) => [p.sign_id, p]));
  const todo = progress ? nextSigns(lesson, progress) : [];
  const begun = lesson.signs.some((s) => bySign.has(s.id));
  const letters = scoredLetters(lesson);
  const described = lesson.signs.some((s) => s.description);
  // Until a sign has something to show, a large card for each would only say 26 times that there is nothing.
  const shown = described || lesson.signs.some((s) => s.demo_path);
  // One page of the Sign Bank for the whole lesson, as for the letters.
  const chart = lesson.signs.every((s) => s.sign_bank_url === lesson.signs[0].sign_bank_url) ? lesson.signs[0]?.sign_bank_url : null;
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
            {chart && (
              <>
                {" · "}
                <TextLink href={chart} external>
                  SgSL Sign Bank
                </TextLink>
              </>
            )}
          </p>
        </>
      }
      actions={
        // Two beside each other until there is room for all, so that the second lines take no height from the signs below.
        <div className="grid grow grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 @min-[37rem]:grid-cols-2 @min-[61rem]:flex">
          {state.status === "ahead" && signedIn && <Skeleton className="min-h-11 @min-[61rem]:w-40" />}
          {todo.length > 0 && (
            <Way
              href={`${base}/learn`}
              variant="primary"
              iconAfter={<IconArrowRight size={18} />}
              label={begun ? "Continue" : "Start"}
              about={`The next ${todo.length === 1 ? "sign" : `${todo.length} signs`}`}
            />
          )}
          <Way
            href={`${base}/practice`}
            // Signed out, that is the button to sign in: nothing is scored without.
            variant={!progress || todo.length > 0 ? "secondary" : "primary"}
            icon={<IconHand size={18} className="@max-[48rem]:hidden" />}
            label="Practise this lesson"
            about="Any sign you pick"
          />
          <Way
            href={`${base}/quiz`}
            icon={<IconQuiz size={18} className="@max-[48rem]:hidden" />}
            label="Take a quiz"
            about="A few signs at random"
          />
          {letters.size > 0 && <Way href={`${base}/spell`} label="Spell a word" about="One letter after another" />}
        </div>
      }
    >
      {!signedIn && <SignInPrompt to="practise and keep your progress" />}
      {progress && begun && todo.length === 0 && lesson.signs.some(canScore) && (
        <Callout tone="success">
          You have tried every sign here that can be scored. Each comes back for review when it is due.
        </Callout>
      )}
      <ul
        className={
          shown ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3" : "grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-3"
        }
      >
        {lesson.signs.map((sign) => {
          const mastery = progress && (canScore(sign) || bySign.has(sign.id)) && (
            <Mastery named level={bySign.get(sign.id)?.mastery ?? 0} max={progress.max_mastery} />
          );
          const practise = `${base}/practice?sign=${sign.id}`;
          if (!shown) {
            return (
              <Card as="li" key={sign.id} padding="sm" interactive={canScore(sign)} className="flex flex-col items-start gap-2">
                <h2 className="font-mono text-lg font-semibold tracking-tight break-all">{sign.gloss}</h2>
                {mastery}
                <div className="mt-auto flex flex-col items-start gap-1 text-sm">
                  {canScore(sign) ? (
                    <Link href={practise} className={cn("font-medium text-accent-fg", cardLinkCover)}>
                      Practise<span className="sr-only"> {sign.gloss}</span>
                    </Link>
                  ) : (
                    <span className="text-muted">Not scored yet</span>
                  )}
                  {!chart && sign.sign_bank_url && (
                    // Above the link that covers the card.
                    <TextLink href={sign.sign_bank_url} external className="relative z-10 pointer-coarse:min-h-11">
                      Sign Bank<span className="sr-only"> entry for {sign.gloss}</span>
                    </TextLink>
                  )}
                </div>
              </Card>
            );
          }
          return (
            <Card as="li" key={sign.id} className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h2 className="font-mono text-2xl font-semibold tracking-tight break-all">{sign.gloss}</h2>
                {mastery}
              </div>
              {sign.demo_path && <Demo path={sign.demo_path} gloss={sign.gloss} />}
              {(sign.description || !sign.demo_path) && (
                <p className="text-sm text-muted">{sign.description ?? "No demonstration yet."}</p>
              )}
              <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <ButtonLink href={practise} size="sm" variant="secondary">
                  Practise<span className="sr-only"> {sign.gloss}</span>
                </ButtonLink>
                {!canScore(sign) && <span className="text-muted">Not scored yet</span>}
                {!chart && sign.sign_bank_url && (
                  <TextLink href={sign.sign_bank_url} external>
                    Sign Bank<span className="sr-only"> entry for {sign.gloss}</span>
                  </TextLink>
                )}
              </div>
            </Card>
          );
        })}
      </ul>
      {!described && (
        <p className="text-sm text-muted">
          {shown ? "Descriptions await review by an SgSL signer." : "There are no demonstrations or descriptions here yet. The SgSL Sign Bank shows the signs, and needs no camera."}
        </p>
      )}
    </Shell>
  );
}

/** A way through the lesson, and below its name what sets it apart from the others. */
function Way({
  label,
  about,
  ...link
}: { href: string; label: string; about: string } & Pick<ComponentProps<typeof ButtonLink>, "variant" | "icon" | "iconAfter">) {
  return (
    <ButtonLink {...link}>
      <span className="flex min-w-0 flex-col leading-tight">
        <span>{label}</span>
        <span className="text-xs font-normal">{about}</span>
      </span>
    </ButtonLink>
  );
}
