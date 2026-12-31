"use client";

import Link from "next/link";
import { type ReactNode, Suspense, useEffect, useState } from "react";

import { FindSign } from "@/components/home/FindSign";
import { SignInFailed } from "@/components/home/SignInFailed";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card, cardLinkCover } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconArrowRight, IconBook, IconClock } from "@/components/ui/Icons";
import { Meter } from "@/components/ui/Meter";
import { NAV_ITEMS } from "@/components/ui/navigation";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Shell } from "@/components/ui/Shell";
import { Skeleton } from "@/components/ui/Skeleton";
import { NO_WAY_IN, ServerUnreachable } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { useSession } from "@/hooks/useSession";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import { useTrackingAhead } from "@/hooks/useTrackingAhead";
import { getJson, type LessonSummary, type Progress } from "@/lib/api";
import { canScore, nextLesson, practised, reviewFirst } from "@/lib/guided";
import { loadRecent } from "@/lib/recent";
import { comeBack } from "@/lib/review";
import { SIGNED_IN_BEFORE, SIGNED_IN_LATELY, storedFlag } from "@/lib/storedFlag";

/** `ahead`: the lessons as they are in the HTML, until the browser has asked for itself. */
export function Home({ ahead }: { ahead: LessonSummary[] | null }) {
  const { me, openedFor, failed, waysIn } = useSession();
  // Signing in lasts two weeks, and who comes back after that is not to think that their progress is gone.
  const [before, setBefore] = useStoredFlag(SIGNED_IN_BEFORE, false);
  useEffect(() => {
    if (me) setBefore(true);
  }, [me, setBefore]);
  const signedOut = before && me === null && !failed;
  const { state, retry } = useLoad(() => getJson<LessonSummary[]>("/api/lessons"));
  const lessons = state.status === "ready" ? (state.data ?? []) : state.status === "loading" ? ahead : null;
  // Asked for together with who is signed in where that is likely somebody, and after it where most are nobody.
  const [together] = useState(() => me === undefined && storedFlag(SIGNED_IN_LATELY, false).get());
  // Read-only, for the per-lesson bars; without it the cards simply show no progress.
  const mine = useLoad(async () => (me || (together && me === undefined) ? getJson<Progress>("/api/progress") : undefined), {
    key: together && (me === undefined || me?.id === openedFor) ? "first" : String(me?.id), // the first need not ask twice
    fresh: () => true,
  });
  const asking = mine.state.status === "loading" || (mine.state.status === "ready" && mine.state.data === undefined);
  const theirs = me && mine.state.status === "ready" ? mine.state.data : null;
  const progress = theirs && (theirs.user_id ?? me!.id) === me!.id ? theirs : null;

  const first = lessons?.[0];
  const due = me ? (progress?.signs.filter((s) => s.due).length ?? 0) : 0;
  const next = lessons && progress ? nextLesson(lessons, progress) : null;
  // With nothing new and nothing due there is still what was missed most lately, which moves no review.
  const idle = Boolean(lessons && progress && !next && due === 0);
  const { state: recent } = useLoad(async () => (idle ? loadRecent() : null), { key: String(idle) });
  // Until it is known what is next for whom, neither a newcomer's button nor another is right.
  const waiting =
    me === undefined
      ? before
      : (me !== null && asking) || (idle && (recent.status === "loading" || (recent.status === "ready" && !recent.data)));
  const newFirst = next !== null && !reviewFirst(progress!);
  // Both buttons open the camera, but not for an attempt that can be scored where the model knows none
  // of the lesson's signs or there is no model. There is progress only for who is signed in.
  const scored = new Set(lessons?.filter((l) => l.can_score_count).map((l) => l.slug));
  useTrackingAhead(
    (next !== null && scored.has(next.lesson.slug)) ||
      Boolean(me && progress?.signs.some((s) => s.due && scored.has(s.category))),
  );
  // What a learner needs; the rest is in the header. What only the signed in have comes last, because it
  // comes later: nothing that is there moves.
  const others = NAV_ITEMS.filter((item) => item.primary && item.href !== "/");
  const tools = [...others.filter((item) => !item.signedIn), ...others.filter((item) => item.signedIn && me)];
  const later = progress && due === 0 && !waiting ? comeBack(progress) : null;
  // The first button says less on a phone when something is beside it, so that this fits there and pushes nothing down.
  const detail = due > 0 || later ? "max-sm:sr-only" : undefined;

  const way = next
    ? { href: `/lessons/${encodeURIComponent(next.lesson.slug)}/learn`, label: next.begun ? "Continue" : "Start", more: next.lesson.title }
    : idle && recent.status === "ready" && recent.data?.lowest.some(canScore)
      ? { href: "/progress/practice", label: "Practise", more: "what you missed most" }
      : lessons && progress
        ? null
        : { href: "#lessons", label: "Browse", more: "lessons" }; // until they have loaded, or when they do not

  return (
    <Shell
      hero
      width="default"
      title="Learn Singapore Sign Language"
      description="Sign to your camera and get a score as you go."
      actions={
        <>
          {signedOut ? (
            <>
              {waysIn[0] && (
                <ButtonLink native href={waysIn[0].href} variant="primary" size="lg" className="max-sm:px-4">
                  Sign in to go on
                </ButtonLink>
              )}
              <p className="flex min-h-12 min-w-0 flex-1 basis-32 items-center pl-1 text-xs text-muted sm:text-sm">
                You are signed out. Your progress is kept.{!waysIn[0] && ` ${NO_WAY_IN}`}
              </p>
            </>
          ) : waiting ? (
            <Skeleton className="h-12 w-56" />
          ) : first && !me && !before ? (
            <ForNewcomers>
              <ButtonLink
                href={`/lessons/${encodeURIComponent(first.slug)}?start`} // the lesson goes on from there once signed in
                variant="primary"
                size="lg"
                className="max-sm:px-4"
                iconAfter={<IconArrowRight size={18} />}
              >
                Start with {first.title}
              </ButtonLink>
            </ForNewcomers>
          ) : way ? (
            <ButtonLink
              href={way.href}
              variant={due > 0 && !newFirst ? "secondary" : "primary"}
              size="lg"
              className="max-sm:px-4"
              iconAfter={<IconArrowRight size={18} />}
            >
              <span>
                {way.label} <span className={detail}>{way.more}</span>
              </span>
            </ButtonLink>
          ) : (
            idle && (
              // No main button: practice moves reviews now too, and a miss would take a sign's mastery away.
              // As high as the button that was there, so that nothing moves.
              <p className="flex min-h-12 flex-col justify-center text-xs text-muted min-[24rem]:text-sm">
                <span className="text-foreground">Nothing is due now. {later}</span>{" "}
                <span>
                  You can still{" "}
                  <TextLink href="/translate" className="py-1">
                    translate
                  </TextLink>{" "}
                  or{" "}
                  <TextLink href="/progress" className="py-1">
                    see your progress
                  </TextLink>
                  .
                </span>
              </p>
            )
          )}
          {due > 0 && (
            <ButtonLink
              href="/review"
              variant={newFirst ? "secondary" : "primary"}
              size="lg"
              className="max-sm:px-3"
              icon={<IconClock size={20} className="max-sm:hidden" />}
            >
              Review {due} {due === 1 ? "sign" : "signs"}
            </ButtonLink>
          )}
          {later && way && (
            <p className="min-w-0 flex-1 basis-32 self-center pl-1 text-xs text-muted sm:text-sm">
              <span className="max-sm:sr-only">Nothing is due now. </span>
              {later}
            </p>
          )}
        </>
      }
    >
      {/* What the address says is read on the client. */}
      <Suspense>
        <SignInFailed />
      </Suspense>

      <Callout tone="warning" title="A student project">
        aSigner is not a substitute for learning from Deaf instructors, and its lesson content has not yet been
        reviewed by a signer of Singapore Sign Language (SgSL).
      </Callout>

      <section aria-labelledby="lessons" className="flex flex-col gap-4">
        <SectionHeading id="lessons">Lessons</SectionHeading>
        {state.status === "error" ? (
          <ServerUnreachable message={state.message} onRetry={retry} />
        ) : lessons === null ? (
          <ul aria-hidden className="grid grid-cols-1 gap-4 @min-[37rem]:grid-cols-2 @min-[61rem]:grid-cols-3">
            {[0, 1].map((i) => (
              <li key={i}>
                {/* As high as a lesson's. */}
                <Card className="flex flex-col gap-4">
                  <Skeleton className="h-7 w-1/2" />
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-1/3" />
                </Card>
              </li>
            ))}
          </ul>
        ) : lessons.length === 0 ? (
          <EmptyState icon={<IconBook size={24} />} title="No lessons yet">
            The server has no lessons to show.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-4 @min-[37rem]:grid-cols-2 @min-[61rem]:grid-cols-3">
            {lessons.map((lesson) => (
              <li key={lesson.slug} className="flex">
                <LessonCard lesson={lesson} progress={progress} />
              </li>
            ))}
          </ul>
        )}
        {state.status === "loading" && !ahead && (
          <p role="status" className="sr-only">
            Loading lessons…
          </p>
        )}
        <FindSign progress={progress} />
      </section>

      <section aria-labelledby="tools" className="flex flex-col gap-4">
        <SectionHeading id="tools">More in aSigner</SectionHeading>
        <ul className="grid grid-cols-1 gap-3 @min-[37rem]:grid-cols-2 @min-[61rem]:grid-cols-3">
          {tools.map((tool) => {
            const Icon = tool.icon;
            return (
              <li key={tool.href} className="flex">
                <Card interactive padding="sm" className="flex w-full flex-col items-start gap-3 @min-[10rem]:flex-row sm:p-4">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-fg">
                    <Icon size={20} />
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <Link href={tool.href} className={`font-semibold text-foreground ${cardLinkCover}`}>
                      {tool.label}
                    </Link>
                    <span className="text-sm text-muted">{tool.description}</span>
                  </span>
                </Card>
              </li>
            );
          })}
        </ul>
      </section>
    </Shell>
  );
}

/**
 * The home page's HTML is the same for everybody. This keeps out of sight what is not for whoever has been signed in
 * here, from before the page's code is there until that puts something else in its place.
 */
function ForNewcomers({ children }: { children: ReactNode }) {
  return (
    <div className="contents" suppressHydrationWarning>
      <script
        // As in Next's guide to preventing a flash before hydration: it runs from the HTML alone. First, or the
        // browser may show what is before it.
        type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: `try{if(localStorage.getItem("asigner.${SIGNED_IN_BEFORE}")==="1")document.currentScript.parentElement.style.visibility="hidden"}catch{}`,
        }}
      />
      {children}
    </div>
  );
}

function LessonCard({ lesson, progress }: { lesson: LessonSummary; progress: Progress | null }) {
  // Progress rows carry their lesson's slug as `category`.
  const mine = progress?.signs.filter((s) => s.category === lesson.slug) ?? [];
  const { done, of } = progress ? practised(lesson, progress) : { done: 0, of: 0 };
  const unscored = lesson.can_score_count === null ? 0 : lesson.sign_count - lesson.can_score_count;
  const mastered = progress ? mine.filter((s) => s.mastery === progress.max_mastery).length : 0;
  return (
    <Card interactive className="flex w-full flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 text-lg font-semibold tracking-tight break-words">
          <Link href={`/lessons/${encodeURIComponent(lesson.slug)}`} className={cardLinkCover}>
            {lesson.title}
          </Link>
        </h3>
        <Badge className="shrink-0 tabular-nums">{lesson.sign_count} signs</Badge>
      </div>
      <p className="text-sm text-muted">
        {lesson.summary}
        {unscored > 0 &&
          (unscored === lesson.sign_count ? " Its signs cannot be scored yet." : ` ${unscored} of its signs cannot be scored yet.`)}
      </p>
      {/* One line with progress or without, which comes later. */}
      <div className="mt-auto flex min-h-5 flex-wrap items-center gap-x-2 text-xs text-muted">
        {of > 0 ? (
          <>
            <span>
              <span className="font-semibold text-foreground tabular-nums">{done}</span> of {of} practised
            </span>
            <Meter
              kind="progress"
              size="sm"
              tone="success"
              value={done}
              max={of}
              label={`${lesson.title}: signs practised`}
              valueText={`${done} of ${of}`}
              className="w-auto min-w-6 flex-1"
            />
            {mastered > 0 && <span className="tabular-nums">{mastered} mastered</span>}
            <IconArrowRight size={16} className="text-accent-fg" />
          </>
        ) : (
          <span aria-hidden className="inline-flex items-center gap-1 text-sm font-medium text-accent-fg">
            Open lesson <IconArrowRight size={16} />
          </span>
        )}
      </div>
    </Card>
  );
}
