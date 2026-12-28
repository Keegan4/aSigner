"use client";

import { useParams } from "next/navigation";
import { useState } from "react";

import { type Session, SignSession } from "@/components/practice/SignSession";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Input } from "@/components/ui/Field";
import { IconCheck, IconHand } from "@/components/ui/Icons";
import { LessonFallback, Shell } from "@/components/ui/Shell";
import { SignInPrompt } from "@/components/ui/States";
import { useLesson } from "@/hooks/useLesson";
import { cn } from "@/lib/cn";
import { outcomeOf, type ReviewSign } from "@/lib/review";
import { MAX_WORD, scoredLetters, spell, wordsFrom } from "@/lib/spelling";

/**
 * Fingerspelling a word, one scored letter after another. The word is kept in
 * this component alone: not in the address, not in storage, not on the server.
 */
export function SpellView() {
  const { slug } = useParams<{ slug: string }>();
  const state = useLesson(slug, { stay: true }); // with the word being typed
  // Held apart from the lesson, which is loaded again whenever the page is shown.
  const [word, setWord] = useState<{ slug: string; queue: ReviewSign[] } | null>(null);
  const lessonPage = `/lessons/${encodeURIComponent(slug)}`;

  // A page that is left is only hidden, but has no slug any more. Its word is to be there on coming back.
  if (word && (!slug || word.slug === slug)) {
    const another = () => setWord(null);
    return (
      <SignSession
        name="Spell"
        unit="letter"
        back={lessonPage}
        backLabel="Back to lesson"
        load={async () => word.queue}
        keepDone
        signIn="spell words and keep your progress"
        empty={null}
        moveOn
        header={(session) => <Word session={session} onLeave={another} />}
        more={() => (
          <Button variant="primary" onClick={another}>
            Spell another word
          </Button>
        )}
      />
    );
  }

  if (state.status !== "ready") return <LessonFallback state={state} />;
  const letters = scoredLetters(state.lesson);
  return (
    <Shell
      back={lessonPage}
      backLabel="Back to lesson"
      title="Spell a word"
      eyebrow={state.lesson.title}
      description="Make one letter after another. Each is scored by itself."
      width="narrow"
    >
      {!state.progress ? (
        <SignInPrompt to="spell words and keep your progress" />
      ) : letters.size === 0 ? (
        <EmptyState icon={<IconHand size={24} />} title="There are no letters to spell with here.">
          This lesson has none that the sign model can score.
        </EmptyState>
      ) : (
        <ChooseWord letters={letters} onChoose={(queue) => setWord({ slug, queue })} />
      )}
    </Shell>
  );
}

function ChooseWord({
  letters,
  onChoose,
}: {
  letters: ReadonlyMap<string, ReviewSign>;
  onChoose: (queue: ReviewSign[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const words = wordsFrom(letters);

  function choose(word: string) {
    const { queue, error } = spell(word, letters);
    setError(error);
    if (queue) onChoose(queue);
  }

  return (
    <Card padding="lg" className="flex flex-col gap-6">
      <form
        className="flex flex-col items-start gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          choose(typed);
        }}
      >
        <Field
          label="Your word or name"
          hint={`Up to ${MAX_WORD} letters. The word is not saved or sent, only an attempt for each letter, as in any practice.`}
          error={error}
          className="w-full"
        >
          <Input
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(undefined);
            }}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            // A browser's extended spell check may send what is typed to its maker.
            spellCheck={false}
            className="font-mono uppercase"
          />
        </Field>
        <Button type="submit" variant="primary">
          Start spelling
        </Button>
      </form>
      {words.length > 0 && (
        <section aria-labelledby="words" className="flex flex-col gap-3 border-t border-line pt-5">
          <h2 id="words" className="text-sm font-semibold">
            Or pick one
          </h2>
          <ul className="flex flex-wrap gap-2">
            {words.map((word) => (
              <li key={word}>
                <Chip className="font-mono" onClick={() => choose(word)}>
                  {word}
                </Chip>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}

const SPOKEN = { recognised: "recognised", missed: "not recognised", skipped: "skipped" } as const;

/** The letters of the word, with how each went and which one is next. */
function Word({ session: { queue, at, passed }, onLeave }: { session: Session; onLeave: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 pt-1">
      <ol aria-label="Letters of the word" className="flex flex-wrap gap-1.5">
        {queue.map((letter, i) => {
          const outcome = outcomeOf(i, passed);
          const recognised = outcome === "recognised";
          return (
            <li
              key={i}
              aria-current={i === at ? "step" : undefined}
              className={cn(
                "flex h-11 w-9 flex-col items-center justify-center rounded-control border font-mono text-lg leading-none font-semibold",
                recognised
                  ? "border-success-line bg-success-soft text-foreground"
                  : i < at
                    ? "border-dashed border-line-strong text-muted"
                    : "border-line bg-surface text-foreground",
                i === at && "ring-2 ring-accent",
              )}
            >
              {letter.gloss}
              {recognised && <IconCheck size={12} className="text-success-fg" />}
              {(i < at || recognised) && <span className="sr-only">: {SPOKEN[outcome]}</span>}
            </li>
          );
        })}
      </ol>
      <Button variant="ghost" size="sm" onClick={onLeave}>
        Change word
      </Button>
    </div>
  );
}
