import { getJson, type Lesson } from "@/lib/api";

/** What /api/signs answers (server/app/routes/signs.py): every sign once, by lesson. */
export type SignIndex = Pick<Lesson, "slug" | "title" | "signs">[];
/** Asked for beside whatever picks some of them out, so that no page has to wait for that to know which lessons to load. */
export const loadIndex = async () => (await getJson<SignIndex>("/api/signs")) ?? [];
export type FoundSign = SignIndex[number]["signs"][number] & { lesson: string; lessonTitle: string };

/** Glosses are written with hyphens or spaces between words, and nobody should have to know which, or if any. */
const words = (text: string) => text.toUpperCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How well a gloss fits, 0 being best; null when it does not. */
function fit(gloss: string, query: string): number | null {
  const parts = words(gloss);
  const whole = parts.join("");
  if (whole === query) return 0;
  if (whole.startsWith(query)) return 1;
  if (parts.some((_, i) => parts.slice(i).join("").startsWith(query))) return 2;
  // One letter is somewhere in nearly every sign.
  return query.length > 1 && whole.includes(query) ? 3 : null;
}

/** The signs that match what was typed: the sign itself first, then those that begin with it, then the rest. */
export function findSigns(index: SignIndex, typed: string): FoundSign[] {
  const query = words(typed).join("");
  if (!query) return [];
  return index
    .flatMap(({ slug, title, signs }) =>
      signs.map((sign) => ({ at: fit(sign.gloss, query), sign: { ...sign, lesson: slug, lessonTitle: title } })),
    )
    .filter(({ at }) => at !== null)
    .sort((a, b) => a.at! - b.at! || a.sign.gloss.localeCompare(b.sign.gloss, "en"))
    .map(({ sign }) => sign);
}
