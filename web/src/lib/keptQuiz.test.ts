import { beforeEach, expect, test, vi } from "vitest";

import type { Lesson, Sign } from "@/lib/api";
import { keepQuiz, keptQuiz, type Quiz } from "@/lib/keptQuiz";

const sign = (id: number): Sign => ({ id, gloss: `S${id}`, description: null, demo_path: null, sign_bank_url: null, can_score: true });
const lesson: Lesson = { slug: "a", title: "A", summary: "", signs: [1, 2, 3].map(sign) };
const of = { user: 7, lesson };
const quiz: Quiz = {
  direction: "produce",
  questions: lesson.signs.map((sign) => ({ sign, choices: lesson.signs })),
  at: 1,
  results: [true],
};

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  });
});

test("a quiz goes on where it was, and past a question that has its answer", () => {
  expect(keptQuiz(of)).toBeNull();
  keepQuiz(quiz, of);
  expect(keptQuiz(of)).toMatchObject({ at: 1, results: [true], questions: quiz.questions });
  keepQuiz({ ...quiz, results: [true, false], sent: 1 }, of);
  expect(keptQuiz(of)).toMatchObject({ at: 2, results: [true, false] });
  expect(keptQuiz(of)!.lost).toBeUndefined();
});

test("an attempt whose result had not come is known, also after a second reload", () => {
  keepQuiz({ ...quiz, sent: 1 }, of);
  const again = keptQuiz(of)!;
  expect(again).toMatchObject({ at: 1, lost: 1 });
  keepQuiz(again, of);
  expect(keptQuiz(of)!.lost).toBe(1);
});

test("it is not for somebody else, for another or a changed lesson, or for long", () => {
  keepQuiz(quiz, of, 0);
  const hour = 60 * 60 * 1000;
  expect(keptQuiz(of, hour)).not.toBeNull();
  expect(keptQuiz(of, hour + 1)).toBeNull();
  expect(keptQuiz({ ...of, user: 8 }, 0)).toBeNull();
  expect(keptQuiz({ ...of, user: null }, 0)).toBeNull();
  expect(keptQuiz({ ...of, lesson: { ...lesson, slug: "b" } }, 0)).toBeNull();
  expect(keptQuiz({ ...of, lesson: { ...lesson, signs: lesson.signs.slice(1) } }, 0)).toBeNull();
  const unlearnt = lesson.signs.map((s) => (s.id === 1 ? { ...s, can_score: false } : s));
  expect(keptQuiz({ ...of, lesson: { ...lesson, signs: unlearnt } }, 0)).toBeNull();
});

test("nothing is left of one that has ended or was given up", () => {
  for (const end of [null, { ...quiz, at: 3, results: [true, null, false] }]) {
    keepQuiz(quiz, of);
    expect(stored.size).toBe(1);
    keepQuiz(end, of);
    expect(stored.size).toBe(0);
  }
});

test("storage that is broken or refuses only means a new quiz", () => {
  stored.set("asigner.quiz.1", "{");
  expect(keptQuiz(of)).toBeNull();
  vi.stubGlobal("sessionStorage", undefined);
  expect(keptQuiz(of)).toBeNull();
  expect(() => keepQuiz(quiz, of)).not.toThrow();
});
