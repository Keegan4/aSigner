import type { PracticeResult } from "@/lib/practice";

// Only what the sign model read is said, never why, nor how a sign is made: nothing here knows that.

/** The model's own test of a sign that it often misreads (server/app/services/model_info.py). */
export type Weak = { misread: number; tested: number };

/** What the model read in a miss, and whether it was the same before. Null when there is nothing to say. */
export function readingText(
  { closest, before, unsure }: Pick<PracticeResult, "closest" | "before" | "unsure">,
  gloss: string,
): string | null {
  if (unsure) return `It looked most like ${gloss}, but not clearly enough to count.`;
  if (!closest) return null;
  const text = `It looked more like ${closest}.`;
  if (!before) return text;
  const { times, of } = before;
  const tries = of === 1 ? "the try" : times === of ? `the ${of} tries` : `${times} of the ${of} tries`;
  return `${text} So did ${tries} before.`;
}

const list = (parts: string[]) => [parts.slice(0, -1).join(", "), ...parts.slice(-1)].filter(Boolean).join(" and ");

/** That misses of these signs may be the model's own. Null when it is not weak at any. */
export function weakText(signs: { gloss: string; weak: Weak | null }[]): string | null {
  const weak = signs.flatMap(({ gloss, weak }) => (weak ? { gloss, ...weak } : []));
  if (weak.length === 0) return null;
  const tests = list(weak.map((s) => `${s.misread} of ${s.tested}`));
  return `The sign model is weak at ${list(weak.map((s) => s.gloss))}: it misread ${tests} clips in its own test.`;
}
