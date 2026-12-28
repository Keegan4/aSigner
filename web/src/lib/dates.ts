/** Days in the reader's language and time zone. The month is a word, since 1/2 is another day to other readers. */
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;

/** "31 Dec 2026" */
export const dayText = (at: Date, locale?: string) => at.toLocaleDateString(locale, DAY);

/** The same with the time, to the second: that is what tells clips of one sign apart. */
export const timeText = (at: Date, locale?: string) =>
  at.toLocaleString(locale, { ...DAY, hour: "numeric", minute: "2-digit", second: "2-digit" });
