import { cn } from "@/lib/cn";
import { axisTop, dayLabel, percent, type PracticeDay } from "@/lib/recent";

/**
 * Attempts per day as columns, the recognised ones at the bottom. The columns
 * are for the eye only: the table below them has every number, for screen
 * readers and for anyone who opens it.
 */
export function DayBars({ days }: { days: PracticeDay[] }) {
  const top = axisTop(Math.max(...days.map((d) => d.attempts)));
  const height = (count: number) => ({ height: `${(100 * count) / top}%` });
  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="font-medium text-foreground">Attempts per day</span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-accent forced-color-adjust-none" />
          Recognised
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-xs bg-line-strong forced-color-adjust-none" />
          Not recognised
        </span>
      </figcaption>
      <div aria-hidden className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs text-muted tabular-nums">
        <div className="flex h-28 flex-col justify-between text-right leading-none">
          {[top, top / 2, 0].map((tick) => (
            <span key={tick} className="flex h-0 items-center justify-end">
              {tick}
            </span>
          ))}
        </div>
        <div className="relative h-28">
          <div className="absolute inset-0 flex flex-col justify-between">
            {[0, 1, 2].map((line) => (
              <span key={line} className="h-px bg-line" />
            ))}
          </div>
          <div className="absolute inset-0 flex">
            {days.map((day, i) => (
              <div key={day.date} className="group relative flex h-full flex-1 flex-col items-center justify-end gap-0.5">
                {day.attempts > day.passed && (
                  <div
                    className="w-3/5 max-w-6 rounded-t-sm bg-line-strong forced-color-adjust-none group-hover:opacity-80"
                    style={height(day.attempts - day.passed)}
                  />
                )}
                {day.passed > 0 && (
                  <div
                    className={cn(
                      "w-3/5 max-w-6 bg-accent forced-color-adjust-none group-hover:opacity-80",
                      day.passed === day.attempts && "rounded-t-sm",
                    )}
                    style={height(day.passed)}
                  />
                )}
                <div
                  className={cn(
                    "pointer-events-none invisible absolute bottom-full z-10 mb-1 rounded-control border border-line bg-surface px-2.5 py-1.5 whitespace-nowrap shadow-raised group-hover:visible",
                    i < days.length / 2 ? "left-0" : "right-0",
                  )}
                >
                  <p>{dayLabel(day.date)}</p>
                  <p>
                    <span className="font-semibold text-foreground">{day.passed}</span> recognised
                  </p>
                  <p>
                    <span className="font-semibold text-foreground">{day.attempts - day.passed}</span> not recognised
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="col-start-2 flex justify-between pt-2">
          <span>{dayLabel(days[0].date)}</span>
          <span>{dayLabel(days[days.length - 1].date)}</span>
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded-control py-1 font-medium text-accent-fg">Show as a table</summary>
        <table className="mt-2 w-full max-w-md text-left tabular-nums">
          <caption className="sr-only">Attempts per day</caption>
          <thead className="text-xs text-muted">
            <tr>
              {["Day", "Attempts", "Recognised", "Share"].map((title) => (
                <th key={title} scope="col" className="py-1 pr-3 font-medium">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date} className="border-t border-line">
                <th scope="row" className="py-1 pr-3 font-normal whitespace-nowrap">
                  {dayLabel(day.date)}
                </th>
                <td className="py-1 pr-3">{day.attempts}</td>
                <td className="py-1 pr-3">{day.passed}</td>
                <td className="py-1">{day.attempts ? `${percent(day.passed, day.attempts)}%` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
