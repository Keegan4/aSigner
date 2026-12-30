"use client";

import { type ReactNode, type Ref, useEffect, useRef } from "react";

import { Card } from "@/components/ui/Card";
import { ChipLink } from "@/components/ui/Chip";
import { IconCircleCheck } from "@/components/ui/Icons";
import { Meter } from "@/components/ui/Meter";
import { bringIntoView } from "@/lib/bringIntoView";
import { type PracticeTarget, practiceHref } from "@/lib/links";

/** The end of a quiz or a review: the score, then the signs by how they went, each linking to its practice page. */
export function SessionSummary({
  label,
  done,
  total,
  spoken,
  groups,
  actions,
  scoreRef,
}: {
  label: string;
  done: number;
  total: number;
  /** The score as a sentence, for screen readers. */
  spoken: string;
  /** Empty groups are left out. */
  groups: { title: string; signs: PracticeTarget[] }[];
  actions: ReactNode;
  /** To move focus to the score (useStepFocus). */
  scoreRef?: Ref<HTMLParagraphElement>;
}) {
  const shown = groups.filter((g) => g.signs.length > 0);
  // It takes the place of a longer page, which was scrolled down to its last button.
  const top = useRef<HTMLSpanElement>(null);
  useEffect(() => bringIntoView(top.current), []);
  return (
    <Card padding="lg" className="flex flex-col items-center gap-5 text-center">
      <span
        ref={top}
        className="flex size-14 scroll-my-4 items-center justify-center rounded-full bg-accent-soft text-accent-fg"
      >
        <IconCircleCheck size={28} />
      </span>
      <p ref={scoreRef} tabIndex={-1} role="status" className="flex flex-col gap-1 outline-none">
        <span aria-hidden className="text-sm font-medium text-muted">
          {label}
        </span>
        <span aria-hidden className="text-4xl font-semibold tracking-tight tabular-nums">
          {done} of {total}
        </span>
        <span className="sr-only">{spoken}</span>
      </p>
      <Meter
        kind="progress"
        tone="success"
        value={done}
        max={Math.max(1, total)}
        label={label}
        valueText={`${done} of ${total}`}
        className="max-w-xs"
      />
      {shown.length > 0 && (
        <div className="flex w-full flex-col gap-4 border-t border-line pt-5 text-left">
          {shown.map((group) => (
            <section key={group.title} aria-label={group.title} className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">{group.title}</h2>
              <ul className="flex flex-wrap gap-2">
                {group.signs.map((sign, i) => (
                  <li key={i}>
                    <ChipLink href={practiceHref(sign)} className="font-mono">
                      {sign.gloss}
                    </ChipLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <div className="flex flex-wrap justify-center gap-2 max-sm:w-full max-sm:flex-col">{actions}</div>
    </Card>
  );
}
