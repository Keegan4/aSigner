/** A sentence that has ended and whose text the server is still writing. */
export type PendingSentence = {
  key: string;
  /** The server's number for it, counted from 1 on each connection. */
  number: number;
  glosses: string[];
  /** The connection went first. The server stores the sentence, but its text will not come here. */
  lost: boolean;
};

/**
 * How many finished sentences the page shows. With hours of them on it, drawing a prediction takes
 * the time the tracking needs. All of them are in past translations.
 */
export const MOST_SHOWN = 50;

/** Newest first. */
export const addFinished = <T>(list: T[], sentence: T): T[] => [sentence, ...list].slice(0, MOST_SHOWN);

/**
 * How many lost ones stay. They never settle and are above everything that was written, so hours on a poor connection
 * would bury it. More than one drop leaves: the server has no more than a few in hand.
 */
export const MOST_LOST = 5;

let added = 0;

/** Newest first, like the finished sentences below them. */
export function addPending(list: PendingSentence[], number: number, glosses: string[]): PendingSentence[] {
  return [{ key: `pending-${++added}`, number, glosses, lost: false }, ...list];
}

/** Its text has arrived. */
export function settlePending(list: PendingSentence[], number: number): PendingSentence[] {
  return list.filter((p) => p.lost || p.number !== number);
}

/** The connection dropped: numbers start again from 1 on the next one. */
export function losePending(list: PendingSentence[]): PendingSentence[] {
  return list.some((p) => !p.lost) ? list.map((p) => ({ ...p, lost: true })).slice(0, MOST_LOST) : list;
}
