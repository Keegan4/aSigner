/**
 * A WebSocket that comes back after a network blip or a server restart. It
 * knows nothing of React or the DOM, so its timing can be tested.
 */

/** Tries after a drop before it gives up and waits for `retry`: about a minute in all. */
export const MAX_TRIES = 8;
const FIRST_DELAY_MS = 1000;
const LONGEST_DELAY_MS = 15_000;
/** A connection that lasted this long was a good one, so the next drop starts counting afresh. */
const STABLE_MS = 5000;

/**
 * Close codes after which trying again cannot help: the server ended the
 * conversation on purpose (1000, for example when it has no usable model),
 * refused a message as too big (1009), or refused who is asking (4401, 4403,
 * and TOO_MANY for someone with too many sockets open).
 */
export const TOO_MANY = 4429;
const FINAL_CODES = new Set([1000, 1009, 4401, 4403, TOO_MANY]);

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
  /** This user has too many sockets open. `retry` helps once one is closed. */
  | "too-many"
  /** Gave up, or the server ended it. `retry` starts again. */
  | "closed";

export type ReconnectingSocket = {
  /** Sends if connected; otherwise the message is dropped. */
  send(data: string | Float32Array): void;
  /** Connects now, with a fresh set of tries. Does nothing while connected or connecting. */
  retry(): void;
  /** Ends it for good. Nothing is reported after this. */
  close(): void;
};

export function openReconnecting(
  url: string,
  on: { state: (state: ConnectionState) => void; message: (data: string) => void },
): ReconnectingSocket {
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tried = 0;

  function connect() {
    let openedAt: number | null = null;
    const socket = new WebSocket(url);
    ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      openedAt = Date.now();
      on.state("open");
    };
    socket.onmessage = (e) => on.message(e.data);
    socket.onclose = (e) => {
      ws = null;
      if (openedAt !== null && Date.now() - openedAt >= STABLE_MS) tried = 0;
      if (e.code === 4401) on.state("signed-out");
      else if (e.code === TOO_MANY) on.state("too-many");
      else if (FINAL_CODES.has(e.code) || tried >= MAX_TRIES) on.state("closed");
      else {
        timer = setTimeout(connect, retryDelay(tried++));
        on.state("reconnecting");
      }
    };
  }

  connect();
  return {
    send(data) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(data as string | Float32Array<ArrayBuffer>);
    },
    retry() {
      if (ws) return;
      clearTimeout(timer);
      tried = 0;
      on.state("reconnecting");
      connect();
    },
    close() {
      clearTimeout(timer);
      if (!ws) return;
      ws.onclose = ws.onmessage = ws.onopen = null;
      ws.close();
      ws = null;
    },
  };
}
