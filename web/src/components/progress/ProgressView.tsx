"use client";

import { RecentPractice } from "@/components/progress/RecentPractice";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ChipLink } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconArrowRight, IconChart, IconClock } from "@/components/ui/Icons";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Mastery, Shell } from "@/components/ui/Shell";
import { Stat, StatGrid } from "@/components/ui/Stat";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type LessonSummary, type Progress, type SignProgress } from "@/lib/api";
import { canScore, practised } from "@/lib/guided";
import { practiceHref } from "@/lib/links";
import { loadRecent } from "@/lib/recent";
import { comeBack, reviewDay } from "@/lib/review";

async function load() {
  const [progress, lessons] = await Promise.all([
    getJson<Progress>("/api/progress"),
    getJson<LessonSummary[]>("/api/lessons"),
  ]);
  return progress && { progress, lessons: lessons ?? [] };
}

export function ProgressView() {
  const { state, retry } = useLoad(load, { fresh: () => true });
  // On its own, so that the page does without it if it alone cannot be had.
  const { state: recent } = useLoad(loadRecent, { fresh: () => true });

  if (state.status !== "ready" || !state.data || recent.status === "loading") {
    return (
      <Shell back="/" backLabel="Lessons" title="Your progress">
        {state.status === "ready" && !state.data ? (
          <SignInPrompt to="see your progress" />
        ) : state.status === "error" ? (
          <ServerUnreachable message={state.message} onRetry={retry} />
        ) : (
          <LoadingBlock lines={5} />
        )}
      </Shell>
    );
  }

  const { progress, lessons } = state.data;
  const max = progress.max_mastery;
  const due = progress.signs.filter((s) => s.due);
  const unscored = progress.signs.filter((s) => !canScore(s)).length;
  const mastered = progress.signs.filter((s) => s.mastery === max).length;
  const total = lessons.reduce((sum, l) => sum + practised(l, progress).of, 0);
  const beyond = lessons.reduce((sum, l) => sum + l.sign_count, 0) - total;
  const practise = (s: SignProgress) => practiceHref({ id: s.sign_id, lesson: s.category });

  return (
    <Shell back="/" backLabel="Lessons" title="Your progress">
      <div className="flex flex-col gap-3">
        <StatGrid columns="3-tight">
          <Stat label="Signs practised" value={`${progress.signs.length} of ${total}`} />
          <Stat label="Due for review" value={String(due.length)} tone={due.length ? "warning" : "neutral"} />
          <Stat label="Mastered" value={String(mastered)} tone={mastered ? "success" : "neutral"} />
        </StatGrid>
        {due.length === 0 && progress.signs.length > 0 && (
          <p className="font-medium">Nothing is due now. {comeBack(progress)}</p>
        )}
        {unscored > 0 && (
          <p className="text-sm text-muted">
            The installed sign model cannot score {unscored} of the signs you have practised.{" "}
            {unscored === 1 ? "Its review waits" : "Their reviews wait"} until it can.
          </p>
        )}
        {beyond > 0 && (
          <p className="text-sm text-muted">
            {beyond} more {beyond === 1 ? "sign" : "signs"} in the lessons cannot be scored yet, and{" "}
            {beyond === 1 ? "is" : "are"} not counted here.
          </p>
        )}
      </div>
      {progress.signs.length === 0 && (
        <EmptyState
          icon={<IconChart size={24} />}
          title="Nothing practised yet."
          actions={
            <ButtonLink href="/" variant="primary">
              Browse lessons
            </ButtonLink>
          }
        >
          Pick a lesson on the home page to start.
        </EmptyState>
      )}

      {due.length > 0 && (
        <section aria-labelledby="review-now" className="flex flex-col gap-3">
          <SectionHeading
            id="review-now"
            description={`${due.length} ${due.length === 1 ? "sign is" : "signs are"} due. Go through them all, or open one to practise it.`}
            actions={
              <ButtonLink href="/review" variant="primary" iconAfter={<IconArrowRight size={18} />}>
                Start review
              </ButtonLink>
            }
          >
            Review now
          </SectionHeading>
          <ul className="flex flex-wrap gap-2">
            {due.map((s) => (
              <li key={s.sign_id}>
                <ChipLink href={practise(s)} icon={<IconClock size={16} />} className="font-mono">
                  {s.gloss}
                </ChipLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {progress.signs.length > 0 &&
        (recent.status === "error" ? (
          <ServerUnreachable message="Your recent practice could not be loaded." onRetry={retry} />
        ) : (
          recent.data && <RecentPractice recent={recent.data} />
        ))}

      {progress.signs.length > 0 && (
        // As in server/app/services/practice.py.
        <p className="-mb-3 text-sm text-muted sm:-mb-5">
          A sign gets a dot each time it is recognised, and then comes back later than before. With {max} dots it is
          mastered. A miss takes all its dots away, and it is due again at once.
        </p>
      )}

      {lessons.map((lesson) => {
        const signs = progress.signs.filter((s) => s.category === lesson.slug);
        if (signs.length === 0) return null;
        const id = `lesson-${lesson.slug}`;
        return (
          <Card as="section" padding="none" key={lesson.slug} aria-labelledby={id} className="overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-4 pb-3 sm:px-5">
              <h2 id={id} className="min-w-0 text-lg font-semibold tracking-tight">
                {lesson.title}
              </h2>
              <p className="text-sm text-muted tabular-nums">
                {signs.length} of {practised(lesson, progress).of} practised
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-y border-line bg-sunken text-xs text-muted">
                  <tr>
                    <th scope="col" className="py-2 pr-2 pl-4 font-medium sm:pl-5">
                      Sign
                    </th>
                    <th scope="col" className="px-2 py-2 font-medium">
                      Mastery
                    </th>
                    <th scope="col" className="py-2 pr-4 pl-2 font-medium sm:pr-5">
                      Next review
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {signs.map((s) => (
                    <tr key={s.sign_id} className="border-t border-line first:border-t-0">
                      <td className="py-2.5 pr-2 pl-4 font-mono font-semibold sm:pl-5">
                        <TextLink href={practise(s)}>{s.gloss}</TextLink>
                      </td>
                      <td className="px-2 py-2.5">
                        <Mastery level={s.mastery} max={max} />
                      </td>
                      <td className="py-2.5 pr-4 pl-2 whitespace-nowrap sm:pr-5">
                        {!canScore(s) ? (
                          <span className="text-muted">Not scored yet</span>
                        ) : s.due || !s.next_review_at ? (
                          <Badge tone="warning">Now</Badge>
                        ) : (
                          <span className="tabular-nums">{reviewDay(s.next_review_at)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </Shell>
  );
}
