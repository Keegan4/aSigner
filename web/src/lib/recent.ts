import { getJson, type Sign } from "@/lib/api";
import type { SignIndex } from "@/lib/findSigns";
import { canScore } from "@/lib/guided";
import type { Weak } from "@/lib/reading";
import { type ReviewSign, signsById } from "@/lib/review";

/** What /api/progress/recent answers (server/app/services/insights.py). */
export type RecentPractice = {
  /** The zone the days are in: the one asked for, or UTC if the server does not know it. */
  timezone: string;
  attempts: number;
  passed: number;
  /** Every day of the period, oldest first, today last. */
  days: PracticeDay[];
  /** Signs are compared from this many attempts on. */
  min_attempts: number;
  compared: number;
  lowest: ({
    sign_id: number;
    gloss: string;
    category: string;
    attempts: number;
    passed: number;
    /** The other sign it was read as more often than the model's own mistakes explain. */
    mixed_with: { sign_id: number; gloss: string; times: number } | null;
    weak: Weak | null;
  } & Pick<Sign, "can_score">)[];
};
export type PracticeDay = { /** YYYY-MM-DD */ date: string; attempts: number; passed: number };

/** The learner's own time zone, which decides where their days begin. */
export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const loadRecent = () =>
  getJson<RecentPractice>(`/api/progress/recent?timezone=${encodeURIComponent(localZone())}`);

/** Why no sign is listed as recognised least often. */
export const whyNone = ({ compared, min_attempts, days }: RecentPractice) =>
  compared > 0
    ? `None: every sign with at least ${min_attempts} attempts was recognised each time.`
    : `Signs are compared once they have ${min_attempts} attempts in these ${days.length} days.`;

/** The signs recognised least often that can be scored, in the server's order. */
export function hardestQueue(recent: RecentPractice, lessons: SignIndex): ReviewSign[] {
  const signs = signsById(lessons);
  return recent.lowest.flatMap((s) => signs.get(s.sign_id) ?? []).filter(canScore);
}

/** A share in whole percent. Only none is 0% and only all is 100%. */
export function percent(part: number, whole: number): number {
  if (part <= 0 || whole <= 0) return 0;
  return part >= whole ? 100 : Math.min(99, Math.max(1, Math.round((100 * part) / whole)));
}

/** The top of a count axis: a round number at or above `max` whose half is whole too. */
export function axisTop(max: number): number {
  for (let unit = 1; ; unit *= 10) {
    for (const step of [2, 4, 6, 10]) if (step * unit >= max) return step * unit;
  }
}

/** "27 Dec" in the reader's language. The date is a calendar day already, so no time zone may shift it. */
export function dayLabel(date: string, locale?: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "UTC" });
}
