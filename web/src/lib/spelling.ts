import type { Lesson } from "@/lib/api";
import { canScore } from "@/lib/guided";
import type { ReviewSign } from "@/lib/review";

/** Letters in a word at most: about two minutes of recording. */
export const MAX_WORD = 15;

// Everyday things, so that nobody has to think of a word. Between them they use
// every letter but Q and X.
const WORDS = [
  "BAG", "ICE", "SUN", "BOOK", "RAIN", "FISH", "LAMP", "CHAIR", "TRAIN", "MOVIE",
  "JACKET", "GARDEN", "WINDOW", "PUZZLE", "HOLIDAY",
];

/** The single letters of a lesson that can be scored, by letter. */
export function scoredLetters(lesson: Lesson): ReadonlyMap<string, ReviewSign> {
  return new Map(
    lesson.signs
      .filter((s) => /^[A-Z]$/.test(s.gloss) && canScore(s))
      .map((s) => [s.gloss, { ...s, lesson: lesson.slug, lessonTitle: lesson.title }]),
  );
}

export const wordsFrom = (letters: ReadonlyMap<string, ReviewSign>) =>
  WORDS.filter((word) => [...word].every((letter) => letters.has(letter)));

/** The signs that spell what was typed, or why it cannot be spelled here. */
export function spell(
  typed: string,
  letters: ReadonlyMap<string, ReviewSign>,
): { queue: ReviewSign[]; error?: undefined } | { queue?: undefined; error: string } {
  const word = [...typed.trim().toUpperCase()];
  if (word.length === 0) return { error: "Type a word or a name first." };
  if (!word.every((c) => /[A-Z]/.test(c))) return { error: "Use the letters A to Z only, without spaces." };
  if (word.length > MAX_WORD) return { error: `Use up to ${MAX_WORD} letters.` };
  const unknown = [...new Set(word.filter((c) => !letters.has(c)))];
  if (unknown.length > 0) return { error: `The sign model cannot score ${unknown.join(", ")} yet.` };
  return { queue: word.flatMap((c) => letters.get(c) ?? []) };
}
