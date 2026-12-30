import type { Lesson, LessonSummary, Progress, Sign } from "@/lib/api";
import type { ReviewSign } from "@/lib/review";

/** Signs in one guided session. */
export const SESSION_SIGNS = 5;
/** At most this many are repeats while there are new signs left, so that a lesson always moves on. */
const REPEATS = 2;

/** More is due than a session holds: new signs on top of that only pile up, since a lesson repeats two of them at a time. */
export const reviewFirst = (progress: Progress) => progress.signs.filter((s) => s.due).length > SESSION_SIGNS;

/** False only for a sign the model is known not to have learnt. */
export const canScore = (sign: Pick<Sign, "can_score">) => sign.can_score !== false;

/**
 * How many of a lesson's signs have been practised, of how many. Signs that the model has not learnt are left out,
 * since no practice would ever fill that gap, but for one that was practised with an earlier model.
 */
export function practised(lesson: LessonSummary, progress: Progress): { done: number; of: number } {
  const mine = progress.signs.filter((s) => s.category === lesson.slug);
  const known = lesson.can_score_count;
  return { done: mine.length, of: known === null ? lesson.sign_count : known + mine.filter((s) => !canScore(s)).length };
}

/**
 * What to do next in a lesson: signs not tried yet, in the lesson's order, with
 * some that are due in between, longest overdue first. Signs that cannot be
 * scored are left out, since nothing would ever mark them as tried. `later`
 * holds signs just skipped, which wait until the other new ones are done.
 */
export function nextSigns(lesson: Lesson, progress: Progress, later: ReadonlySet<number> = new Set()): ReviewSign[] {
  const signs = lesson.signs.filter(canScore);
  const mine = new Map(progress.signs.map((p) => [p.sign_id, p]));
  const untried = signs.filter((s) => !mine.has(s.id));
  const fresh = [...untried.filter((s) => !later.has(s.id)), ...untried.filter((s) => later.has(s.id))];
  const since = (s: Sign) => Date.parse(mine.get(s.id)?.next_review_at ?? "") || 0;
  const due = signs.filter((s) => mine.get(s.id)?.due).sort((a, b) => since(a) - since(b));

  const repeats = due.slice(0, Math.max(REPEATS, SESSION_SIGNS - fresh.length));
  const added = fresh.slice(0, SESSION_SIGNS - Math.min(repeats.length, SESSION_SIGNS));
  // One known, one new, and so on; what is left of the longer list at the end.
  const mixed = Array.from({ length: SESSION_SIGNS }, (_, i) => [repeats[i], added[i]]).flat();
  return mixed.filter((s) => s !== undefined).map((s) => ({ ...s, lesson: lesson.slug, lessonTitle: lesson.title }));
}

/**
 * The lesson to go on with: the first one begun that has new signs left, else the
 * first with any. Null when every sign that can be scored has been tried.
 */
export function nextLesson(
  lessons: LessonSummary[],
  progress: Progress,
): { lesson: LessonSummary; begun: boolean } | null {
  const open = lessons
    .map((lesson) => ({ lesson, tried: progress.signs.filter((s) => s.category === lesson.slug) }))
    // Signs tried with an earlier model may be among those that cannot be scored any more.
    .filter(({ lesson, tried }) => tried.filter(canScore).length < (lesson.can_score_count ?? lesson.sign_count));
  const next = open.find(({ tried }) => tried.length > 0) ?? open[0];
  return next ? { lesson: next.lesson, begun: next.tried.length > 0 } : null;
}
