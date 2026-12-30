import type { Lesson, Sign } from "@/lib/api";

export type Quiz = {
  direction: "recognise" | "produce";
  questions: { sign: Sign; choices: Sign[] }[];
  at: number;
  /** Per question left behind or answered: whether it was right, or null when skipped. */
  results: (boolean | null)[];
  /** The question whose attempt was sent to be scored last. */
  sent?: number;
  /** The question at which that was before a reload lost what came of it. The attempt may be stored. */
  lost?: number;
};

/** The last one under way in this tab, for a phone that loads the page again. Another name when what is kept changes. */
const KEY = "asigner.quiz.1";
const STALE_MS = 60 * 60 * 1000;

/** Whose it is, and the lesson it was made from: with other signs, or others that can be scored, it would not fit. */
export type QuizOf = { user: number | null; lesson: Lesson };
const nameOf = ({ user, lesson }: QuizOf) => JSON.stringify([user, lesson]);

/** Null, or one that has ended, takes away what was kept. */
export function keepQuiz(quiz: Quiz | null, of: QuizOf, now = Date.now()) {
  try {
    if (quiz && quiz.at < quiz.questions.length) sessionStorage.setItem(KEY, JSON.stringify({ quiz, of: nameOf(of), at: now }));
    else sessionStorage.removeItem(KEY);
  } catch {} // it may be missing or refuse, and then a reload begins again
}

/** The one to go on with, at the first question without an answer. */
export function keptQuiz(of: QuizOf, now = Date.now()): Quiz | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (!kept || kept.of !== nameOf(of) || now - kept.at > STALE_MS) return null;
    const quiz: Quiz = kept.quiz;
    const at = quiz.results.length;
    return { ...quiz, at, lost: quiz.sent === at ? at : undefined };
  } catch {
    return null;
  }
}
