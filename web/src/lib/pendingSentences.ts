/** A sentence that has ended and whose text the server is still writing. */
export type PendingSentence = {
  key: string;
  /** The server's number for it, counted from 1 on each connection. */
  number: number;
  glosses: string[];
  /** The connection went first. The server stores the sentence, but its text will not come here. */
  lost: boolean;
};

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
  return list.some((p) => !p.lost) ? list.map((p) => ({ ...p, lost: true })) : list;
}
