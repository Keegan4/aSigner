import type { Lesson } from "@/lib/api";
import type { SignIndex } from "@/lib/findSigns";
import { canScore } from "@/lib/guided";
import { type ReviewSign, signsById } from "@/lib/review";

/** The page that practises two signs in turn, beginning with the first. */
export const pairHref = (first: number, second: number) => `/progress/practice/${first}-${second}`;

/** The ids in its address; none when it does not name two signs. */
export function pairOf(signs = ""): number[] {
  const ids = /^(\d+)-(\d+)$/.exec(signs)?.slice(1).map(Number) ?? [];
  return ids[0] === ids[1] ? [] : ids;
}

/** The lessons that have to be loaded for these signs, each once. */
export const lessonsOf = (ids: number[], index: SignIndex): string[] =>
  index.filter((lesson) => lesson.signs.some((s) => ids.includes(s.id))).map((lesson) => lesson.slug);

/** One, the other, and both again. Nothing unless both can be scored. */
export function inTurn(ids: number[], lessons: Lesson[]): ReviewSign[] {
  const signs = signsById(lessons);
  const pair = ids.flatMap((id) => signs.get(id) ?? []).filter(canScore);
  return pair.length === 2 ? [...pair, ...pair] : [];
}
