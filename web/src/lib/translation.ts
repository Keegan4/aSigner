import type { Translation } from "@/lib/api";

/** The words to show, say and copy. */
export const shownText = ({ sentence, corrected }: Pick<Translation, "sentence" | "corrected">) => corrected ?? sentence;

/**
 * Whether the language model put words of its own around the signs. Otherwise the sentence is
 * the signs themselves, with a run of letters as one word (`plain` in server/app/services/sentence.py).
 */
export const writtenAround = ({ glosses, sentence }: Pick<Translation, "glosses" | "sentence">) => sentence.replaceAll(" ", "") !== glosses.join("").replaceAll(" ", "");

/**
 * A font size that lets a text fill most of a screen with either side up, given that a letter is
 * about 0.6 of it wide: its longest word fits on a line, and all lines below one another. In rem at
 * the least, so that larger text in the browser is larger here too; the rest is then scrolled to.
 */
export function fillingSize(text: string): string {
  const longest = Math.max(...text.split(/\s+/).map((word) => word.length), 1);
  const wide = Math.min(85 / (0.7 * longest), 40);
  const high = Math.min(115 / Math.sqrt(text.length || 1), 40);
  return `max(2rem, min(${wide.toFixed(1)}vw, ${high.toFixed(1)}vmin))`;
}
