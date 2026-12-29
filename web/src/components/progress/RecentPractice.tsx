import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DayBars } from "@/components/ui/DayBars";
import { Meter } from "@/components/ui/Meter";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { canScore } from "@/lib/guided";
import { practiceHref } from "@/lib/links";
import { pairHref } from "@/lib/pair";
import { weakText } from "@/lib/reading";
import { localZone, percent, type RecentPractice as Recent, whyNone } from "@/lib/recent";

/** The last two weeks: how much was tried, how much of it was recognised, and which signs least. */
export function RecentPractice({ recent }: { recent: Recent }) {
  const { attempts, passed, days, lowest, min_attempts } = recent;
  const practised = days.filter((d) => d.attempts > 0).length;
  const left = lowest.filter((s) => !canScore(s)).map((s) => s.gloss);
  const scored = lowest.length - left.length;
  const weak = weakText(lowest);
  return (
    <Card as="section" aria-labelledby="recent" className="flex flex-col gap-5">
      <SectionHeading
        id="recent"
        description={
          attempts === 0
            ? undefined
            : `${attempts} ${attempts === 1 ? "attempt" : "attempts"} on ${practised} ${practised === 1 ? "day" : "days"}. ${passed} recognised (${percent(passed, attempts)}%).`
        }
      >
        Last {days.length} days
      </SectionHeading>
      {attempts === 0 ? (
        <p className="text-sm text-muted">
          No attempts in the last {days.length} days. <TextLink href="/">Pick a lesson</TextLink> and what you practise
          shows up here.
        </p>
      ) : (
        <>
          <DayBars days={days} />
          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h3 className="text-sm font-semibold">Recognised least often</h3>
              {scored > 0 && (
                <ButtonLink href="/progress/practice" size="sm">
                  Practise{" "}
                  {scored === 1 ? lowest.find(canScore)!.gloss : left.length > 0 ? `${scored} of these` : `these ${scored}`}
                </ButtonLink>
              )}
            </div>
            {lowest.length > 0 ? (
              <>
                <ul className="flex flex-col gap-2">
                  {lowest.map((s) => (
                    <li key={s.sign_id} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_4.5rem] items-center gap-3 text-sm">
                      <TextLink
                        href={practiceHref({ id: s.sign_id, lesson: s.category })}
                        className="font-mono font-semibold break-words"
                      >
                        {s.gloss}
                      </TextLink>
                      <Meter
                        size="sm"
                        value={s.passed}
                        max={s.attempts}
                        label={`${s.gloss}: attempts recognised`}
                        valueText={`${percent(s.passed, s.attempts)}%`}
                      />
                      <span className="text-right text-muted tabular-nums">
                        {s.passed} of {s.attempts}
                      </span>
                      {s.mixed_with && (
                        <p className="col-span-3 -mt-1 text-muted">
                          Looked more like {s.mixed_with.gloss} {s.mixed_with.times} times.{" "}
                          <TextLink href={pairHref(s.sign_id, s.mixed_with.sign_id)}>
                            Practise {s.gloss} and {s.mixed_with.gloss} in turn
                          </TextLink>
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted">
                  Only signs with at least {min_attempts} attempts are compared.
                  {left.length > 0 && ` The installed sign model cannot score ${left.join(", ")}.`}
                  {weak && ` ${weak}`}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted">{whyNone(recent)}</p>
            )}
          </div>
        </>
      )}
      {recent.timezone !== localZone() && <p className="text-xs text-muted">Days begin at midnight {recent.timezone}.</p>}
    </Card>
  );
}
