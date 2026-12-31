/** Days in the reader's language and time zone. The month is a word, since 1/2 is another day to other readers. */
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;

const HALF_A_YEAR = 182 * 24 * 60 * 60 * 1000;

/**
 * As `toLocaleString`, which makes a formatter anew each time when it is told what to show: forty times as slow, and
 * a list has a thousand dates. Kept by the zone's offset too, for whoever travels while the page is open, at that
 * time and half a year before: summer in Chicago is as far from UTC as winter in New York.
 */
function kept(options: Intl.DateTimeFormatOptions) {
  const formatters = new Map<string, Intl.DateTimeFormat>();
  return (at: Date, locale?: string) => {
    // `format` throws for one, and a model's file may say anything of when it was trained.
    if (Number.isNaN(at.getTime())) return "Invalid Date";
    const before = new Date(at.getTime() - HALF_A_YEAR);
    const key = `${locale} ${at.getTimezoneOffset()} ${before.getTimezoneOffset()}`;
    let formatter = formatters.get(key);
    if (!formatter) formatters.set(key, (formatter = new Intl.DateTimeFormat(locale, options)));
    return formatter.format(at);
  };
}

/** "31 Dec 2026" */
export const dayText = kept(DAY);

/** The same with the time. */
export const minuteText = kept({ ...DAY, hour: "numeric", minute: "2-digit" });

/** And to the second: that is what tells clips of one sign apart. */
export const timeText = kept({ ...DAY, hour: "numeric", minute: "2-digit", second: "2-digit" });
