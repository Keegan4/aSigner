/**
 * A WebSocket that comes back after a network blip or a server restart. It
 * knows nothing of React or the DOM, so its timing can be tested.
 */

import { otherUserSeen } from "@/lib/otherUser";

/** Tries after a drop before it gives up and waits for `retry`: about a minute in all. */
export const MAX_TRIES = 8;
const FIRST_DELAY_MS = 1000;
const LONGEST_DELAY_MS = 15_000;
/** A connection that lasted this long was a good one, so the next drop starts counting afresh. */
const STABLE_MS = 5000;

/** A connection that is not there after this long is given up, and tried again like one that dropped. */
export const CONNECT_MS = 15_000;
/**
 * So is one on which an answer is overdue. The server may be busy writing
 * sentences first, which takes up to 15 seconds each (services/sentence.py).
 */
export const ANSWER_MS = 25_000;

/**
 * Close codes after which trying again cannot help: the server ended the
 * conversation on purpose (1000, for example when it has no usable model),
 * refused a message as too big (1009), or refused who is asking (4401, 4403,
 * TOO_MANY for someone with too many sockets open, and OTHER_USER when that is
 * not the user the page was opened for).
 */
export const TOO_MANY = 4429;
export const OTHER_USER = 4409;
const FINAL_CODES = new Set([1000, 1009, 4401, 4403, TOO_MANY, OTHER_USER]);

/**
 * Names the user a page was opened for, as `actingAs` does in a request: the
 * only header a page can set for a WebSocket. Must match server/app/ws/session.py,
 * which refuses with OTHER_USER. Null names nobody.
 */
export const forUser = (user: number | null) => (user === null ? [] : [`asigner.user.${user}`]);

export const TOO_MANY_TEXT =
  "aSigner is open in too many tabs. Close some that are practising or translating, then try again.";

/**
 * How long to wait before try number `tried` (from 0). It doubles up to a limit,
 * and a random half of it is added because a restarted server loses every client
 * at the same moment: without that they would all come back at once, every time.
 */
export function retryDelay(tried: number, random: () => number = Math.random): number {
  const longest = Math.min(LONGEST_DELAY_MS, FIRST_DELAY_MS * 2 ** tried);
  return longest / 2 + (longest / 2) * random();
}

/** What is reported; before the first report it is connecting. */
export type ConnectionState =
  | "open"
  /** Dropped; the next try is on its way. */
  | "reconnecting"
  | "signed-out"
  /** Somebody other than the user it was opened for has signed in since. */
  | "other-user"
  /** This user has too many sockets open. `retry` helps once one is closed. */
  | "too-many"
  /** Gave up, or the server ended it. `retry` starts again. */
  | "closed";

export type ReconnectingSocket = {
  /** Sends if connected; otherwise the message is dropped. */
  send(data: string | Float32Array): void;
  /**
   * Says that the server owes a message. A network that goes away without a
   * word leaves the socket open, and this is how its end is noticed.
   */
  expectAnswer(): void;
  /** Connects now, with a fresh set of tries. Does nothing while connected or connecting. */
  retry(): void;
  /** Ends it for good. Nothing is reported after this. */
  close(): void;
};

export function openReconnecting(
  url: string,
  on: { state: (state: ConnectionState) => void; message: (data: string) => void },
  user: number | null = null,
): ReconnectingSocket {
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overdue: ReturnType<typeof setTimeout> | undefined;
  let tried = 0;
  /** Whether being back online is reason to try again: not after the server's own refusal. */
  let lost = false;

  function connect() {
    let openedAt: number | null = null;
    lost = false;
    const socket = new WebSocket(url, forUser(user));
    ws = socket;
    socket.binaryType = "arraybuffer";
    overdue = setTimeout(drop, CONNECT_MS);
    socket.onopen = () => {
      openedAt = Date.now();
      answered();
      on.state("open");
    };
    socket.onmessage = (e) => {
      answered();
      on.message(e.data);
    };
    socket.onclose = (e) => {
      ws = null;
      answered();
      if (openedAt !== null && Date.now() - openedAt >= STABLE_MS) tried = 0;
      if (e.code === 4401) on.state("signed-out");
      else if (e.code === OTHER_USER) {
        otherUserSeen();
        on.state("other-user");
      }
      else if (e.code === TOO_MANY) on.state("too-many");
      else if (FINAL_CODES.has(e.code)) on.state("closed");
      else if (tried >= MAX_TRIES) {
        lost = true;
        on.state("closed");
      } else {
        lost = true;
        timer = setTimeout(connect, retryDelay(tried++));
        on.state("reconnecting");
      }
    };
  }

  function answered() {
    clearTimeout(overdue);
    overdue = undefined;
  }

  /** Ends the connection as if it had dropped, without waiting for the other side to agree. */
  function drop() {
    const socket = ws;
    if (!socket) return;
    const { onclose } = socket;
    socket.onclose = socket.onmessage = socket.onopen = null;
    socket.close();
    onclose?.call(socket, { code: 1006 } as CloseEvent);
  }

  function retry() {
    if (ws) return;
    clearTimeout(timer);
    tried = 0;
    on.state("reconnecting");
    connect();
  }

  const online = () => lost && retry();
  globalThis.addEventListener?.("offline", drop);
  globalThis.addEventListener?.("online", online);
  connect();
  return {
    send(data) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(data as string | Float32Array<ArrayBuffer>);
    },
    expectAnswer() {
      if (ws?.readyState === WebSocket.OPEN) overdue ??= setTimeout(drop, ANSWER_MS);
    },
    retry,
    close() {
      clearTimeout(timer);
      answered();
      globalThis.removeEventListener?.("offline", drop);
      globalThis.removeEventListener?.("online", online);
      if (!ws) return;
      ws.onclose = ws.onmessage = ws.onopen = null;
      ws.close();
      ws = null;
    },
  };
}
