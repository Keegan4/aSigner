"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { PracticeSession } from "@/components/practice/PracticeSession";
import { Button, ButtonLink, OptionButton } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { IconArrowRight, IconFilm, IconHand, IconInfo } from "@/components/ui/Icons";
import { Kbd } from "@/components/ui/Kbd";
import { Meter } from "@/components/ui/Meter";
import { SessionSummary } from "@/components/ui/SessionSummary";
import { Demo, Shell, lessonFallback } from "@/components/ui/Shell";
import { SignInPrompt } from "@/components/ui/States";
import type { Lesson, Sign } from "@/lib/api";
import { useLesson } from "@/hooks/useLesson";
import { useCharacterKeys } from "@/hooks/useCharacterKeys";
import { usePageUser, useSession } from "@/hooks/useSession";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useStepFocus } from "@/hooks/useStepFocus";
import { cn } from "@/lib/cn";
import { canScore } from "@/lib/guided";
import { keepQuiz, keptQuiz, type Quiz } from "@/lib/keptQuiz";
import { MOCK_PRACTICE } from "@/lib/practice";

const QUESTIONS = 5;
const CHOICES = 4;

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A quiz on some of the lesson's signs, or on `pool` when given. */
function makeQuiz(lesson: Lesson, direction: Quiz["direction"], pool?: Sign[]): Quiz {
  pool ??= direction === "recognise" ? lesson.signs.filter((s) => s.demo_path) : lesson.signs.filter(canScore);
  const questions = shuffled(pool)
    .slice(0, QUESTIONS)
    .map((sign) => ({
      sign,
      choices: shuffled([
        sign,
        ...shuffled(lesson.signs.filter((s) => s.id !== sign.id)).slice(0, CHOICES - 1),
      ]),
    }));
  return { direction, questions, at: 0, results: [] };
}

export function QuizView() {
  const { slug } = useParams<{ slug: string }>();
  const state = useLesson(slug, { stay: true }); // with the quiz under way
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const user = usePageUser();
  const { failed } = useSession();
  // As the quiz was made from it: what is loaded later may differ.
  const [made, setMade] = useState<Lesson | null>(null);
  const [lookedFor, setLookedFor] = useState<number | null>();
  // Again for whoever is known only later, because the server could not say at first.
  if (state.status === "ready" && user !== undefined && (!made || (!quiz && user !== lookedFor))) {
    setMade(state.lesson);
    setLookedFor(user);
    setQuiz(keptQuiz({ user, lesson: state.lesson }));
  }
  useEffect(() => {
    if (!made || user === undefined || (failed && !quiz)) return;
    keepQuiz(quiz, { user, lesson: made });
  }, [quiz, made, user, failed]);

  const question = quiz?.questions[quiz.at];
  const answered = quiz !== null && quiz.results.length > quiz.at;
  const correct = quiz?.results.filter(Boolean).length ?? 0;
  const answer = (right: boolean) =>
    setQuiz((q) => q && (q.results.length > q.at ? q : { ...q, results: [...q.results, right] }));
  const advance = () => {
    setChosen(null);
    setQuiz((q) => q && { ...q, at: q.at + 1, results: q.results.length > q.at ? q.results : [...q.results, null] });
  };
  const choose = (choice: Sign) => {
    setChosen(choice.id);
    answer(choice.id === question?.sign.id);
  };
  const [characterKeys] = useCharacterKeys();
  const line = useStepFocus<HTMLParagraphElement>(quiz ? quiz.at : "choosing");
  // Making a sign has the practice session's own keys.
  const naming = quiz?.direction === "recognise" && question !== undefined;
  useShortcuts(
    !naming
      ? {}
      : answered
        ? { enter: advance }
        : Object.fromEntries(question.choices.map((choice, i) => [String(i + 1), () => choose(choice)])),
  );

  if (state.status !== "ready" || !made) {
    return lessonFallback(state.status === "ready" ? { status: "loading" } : state);
  }

  const { lesson } = state;
  // Signed out nothing is scored, so the camera is not asked for either.
  const canSign = state.progress !== null || MOCK_PRACTICE;
  const back = `/lessons/${encodeURIComponent(lesson.slug)}`;
  const scored = lesson.signs.some(canScore);
  const withDemo = lesson.signs.filter((s) => s.demo_path).length;
  const shell = (children: React.ReactNode, wide = false) => (
    <Shell
      back={back}
      backLabel="Back to lesson"
      title={`Quiz: ${lesson.title}`}
      width={wide ? "default" : "narrow"}
    >
      {children}
    </Shell>
  );

  if (!quiz) {
    return shell(
      <>
        {!canSign && <SignInPrompt to="have your signing scored" />}
        <div className={cn("grid grid-cols-1 gap-4", withDemo > 0 && "sm:grid-cols-2")}>
          <Choice
            icon={<IconHand size={22} />}
            title="Make the sign"
            text="You are shown a letter or word and sign it to the camera."
            disabled={!scored || !canSign}
            note={
              !scored
                ? "The installed sign model has not learnt any sign in this lesson."
                : canSign
                  ? undefined
                  : "Sign in first."
            }
            onStart={() => setQuiz(makeQuiz(lesson, "produce"))}
          />
          {withDemo > 0 && (
            <Choice
              icon={<IconFilm size={22} />}
              title="Name the sign"
              text="You are shown a demonstration and choose what it means."
              onStart={() => setQuiz(makeQuiz(lesson, "recognise"))}
            />
          )}
        </div>
      </>,
    );
  }

  if (!question) {
    const total = quiz.questions.length;
    const signsThat = (result: boolean | null) =>
      quiz.questions.filter((_, i) => quiz.results[i] === result).map((q) => q.sign);
    const missed = signsThat(false);
    const skipped = signsThat(null);
    const targets = (signs: Sign[]) => signs.map((s) => ({ id: s.id, gloss: s.gloss, lesson: lesson.slug }));
    const again = [...missed, ...skipped];
    return shell(
      <SessionSummary
        scoreRef={line}
        label="Your score"
        done={correct}
        total={total}
        spoken={`You got ${correct} of ${total}.`}
        groups={[
          { title: "Missed", signs: targets(missed) },
          { title: "Skipped", signs: targets(skipped) },
        ]}
        actions={
          <>
            {again.length > 0 && (
              <Button variant="primary" onClick={() => setQuiz(makeQuiz(lesson, quiz.direction, again))}>
                Go over {again.length === 1 ? "it" : `these ${again.length}`} again
              </Button>
            )}
            <Button variant={again.length > 0 ? "secondary" : "primary"} onClick={() => setQuiz(null)}>
              Another quiz
            </Button>
            <ButtonLink href={back}>Back to lesson</ButtonLink>
          </>
        }
      />,
    );
  }

  const nextLabel = quiz.at + 1 === quiz.questions.length ? "See your score" : "Next question";
  const progress = (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <p ref={line} tabIndex={-1} className="font-medium text-foreground outline-none">
          Question {quiz.at + 1} of {quiz.questions.length}
        </p>
        <p className="text-muted tabular-nums">{correct} right so far</p>
      </div>
      <Meter
        kind="progress"
        size="sm"
        value={quiz.at + (answered ? 1 : 0)}
        max={quiz.questions.length}
        label="Quiz progress"
        valueText={`${quiz.at + (answered ? 1 : 0)} of ${quiz.questions.length} answered`}
      />
    </div>
  );

  return shell(
    <>
      {progress}
      {quiz.direction === "produce" ? (
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
          <Card className="flex items-center justify-between gap-2 lg:flex-col lg:items-start lg:justify-start">
            <div className="flex min-w-0 items-baseline gap-3 lg:flex-col lg:items-start lg:gap-2">
              <p className="text-sm font-medium text-muted">Sign</p>
              <p className="font-mono text-3xl font-semibold tracking-tight break-all lg:text-5xl">
                {question.sign.gloss}
              </p>
            </div>
            {!answered && (
              <Button variant="ghost" size="sm" onClick={advance} className="shrink-0 lg:mt-2 lg:-ml-3">
                Skip
              </Button>
            )}
          </Card>
          {/* Only the first attempt at each question counts. */}
          {canSign ? (
            <PracticeSession
              sign={question.sign}
              signBank={question.sign.sign_bank_url}
              onSent={() => setQuiz((q) => q && { ...q, sent: q.at })}
              onResult={(r) => answer(r.passed)}
              extra={quiz.lost === quiz.at}
              next={{ label: nextLabel, go: advance, primary: true }}
              retryMisses={false}
            />
          ) : (
            <SignInPrompt to="have your signing scored" />
          )}
        </div>
      ) : (
        <>
          {/* A new one for each question, or the last sign would stay until the next has loaded. No higher than leaves
              room for the answers. */}
          <div key={quiz.at} className="mx-auto w-full max-w-[max(17rem,calc((100svh-31rem)*16/9))]">
            <Demo path={question.sign.demo_path} gloss="this sign" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {question.choices.map((choice, i) => {
              const right = choice.id === question.sign.id;
              const state = !answered
                ? "idle"
                : right
                  ? "correct"
                  : choice.id === chosen
                    ? "wrong"
                    : "dimmed";
              return (
                <OptionButton
                  key={choice.id}
                  state={state}
                  disabled={answered}
                  shortcut={characterKeys ? String(i + 1) : undefined}
                  onClick={() => choose(choice)}
                >
                  {choice.gloss}
                </OptionButton>
              );
            })}
          </div>
          {answered && (
            <div role="status" className="flex flex-col items-start gap-3">
              <p className="text-base font-medium">
                {chosen === question.sign.id ? "Correct." : `It was ${question.sign.gloss}.`}
              </p>
              <Button variant="primary" onClick={advance} iconAfter={<IconArrowRight size={18} />}>
                {nextLabel}
                <Kbd className="ml-1 border-on-accent/40 bg-transparent text-on-accent shadow-none pointer-coarse:hidden">
                  <span aria-hidden>Enter</span>
                </Kbd>
              </Button>
            </div>
          )}
        </>
      )}
    </>,
    quiz.direction === "produce",
  );
}

function Choice({
  icon,
  title,
  text,
  note,
  disabled,
  onStart,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  note?: string;
  disabled?: boolean;
  onStart: () => void;
}) {
  return (
    <Card className="flex flex-col gap-3">
      <span className="flex size-11 items-center justify-center rounded-control bg-accent-soft text-accent-fg">
        {icon}
      </span>
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="text-sm text-muted">{text}</p>
      {note && (
        <p className="flex items-start gap-2 text-sm text-muted">
          <IconInfo size={16} className="mt-0.5" />
          <span className="min-w-0">{note}</span>
        </p>
      )}
      <Button variant="primary" onClick={onStart} disabled={disabled} className="mt-auto self-start">
        Start
      </Button>
    </Card>
  );
}
