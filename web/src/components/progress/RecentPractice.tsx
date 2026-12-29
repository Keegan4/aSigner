import { TextLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DayBars } from "@/components/ui/DayBars";
import { Meter } from "@/components/ui/Meter";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { practiceHref } from "@/lib/links";
import { localZone, percent, type RecentPractice as Recent } from "@/lib/recent";

/** The last two weeks: how much was tried, how much of it was recognised, and which signs least. */
export function RecentPractice({ recent }: { recent: Recent }) {
  const { attempts, passed, days, lowest, compared, min_attempts } = recent;
  const practised = days.filter((d) => d.attempts > 0).length;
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
            <h3 className="text-sm font-semibold">Recognised least often</h3>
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
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted">Only signs with at least {min_attempts} attempts are compared.</p>
              </>
            ) : (
              <p className="text-sm text-muted">
                {compared > 0
                  ? `None: every sign with at least ${min_attempts} attempts was recognised each time.`
                  : `Signs are compared once they have ${min_attempts} attempts in these ${days.length} days.`}
              </p>
            )}
          </div>
        </>
      )}
      {recent.timezone !== localZone() && <p className="text-xs text-muted">Days begin at midnight {recent.timezone}.</p>}
    </Card>
  );
}
