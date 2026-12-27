/** A sign and the slug of the lesson it is in. */
export type PracticeTarget = { id: number; gloss: string; lesson: string };

export function practiceHref({ id, lesson }: Pick<PracticeTarget, "id" | "lesson">): string {
  return `/lessons/${encodeURIComponent(lesson)}/practice?sign=${id}`;
}
