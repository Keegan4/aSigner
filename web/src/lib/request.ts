import { otherUserSeen } from "@/lib/otherUser";

/** Longer than any answer takes on a slow phone connection; the sentence model's own limit on the server is as long. */
export const TIMEOUT_MS = 15_000;
/** For a recorded take, which a slow connection needs longer to send. */
export const UPLOAD_TIMEOUT_MS = 60_000;

export type Answer = { status: number; ok: boolean; json<T>(): T; bytes(): ArrayBuffer };

/** A request that got no usable answer. The message is a sentence to show. */
export class RequestError extends Error {
  constructor(
    message: string,
    /** The status the server answered with, or null when no answer came. */
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

const ACTING_AS = "X-User-Id";
const OFFLINE = "You are offline. Check your connection.";
const UNREACHABLE = "The aSigner server cannot be reached right now.";
const TOO_SLOW = "The aSigner server is taking too long to answer.";
const BROKEN = "The aSigner server has a problem right now.";

/**
 * `fetch` that always ends: with the whole answer, whatever its status, or with
 * a RequestError once `timeoutMs` have passed or the connection fails. Use it
 * for every request, because `fetch` alone may wait forever.
 */
export async function request(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Answer> {
  const giveUp = new AbortController();
  let slow = false;
  const timer = setTimeout(() => {
    slow = true;
    giveUp.abort();
  }, timeoutMs);
  try {
    const res = await fetch(path, { credentials: "same-origin", ...init, signal: giveUp.signal });
    const body = await res.arrayBuffer(); // the body can stall as well
    if (res.status === 409 && new Headers(init.headers).has(ACTING_AS)) otherUserSeen();
    return {
      status: res.status,
      ok: res.ok,
      json<T>() {
        try {
          return JSON.parse(new TextDecoder().decode(body)) as T;
        } catch {
          throw new RequestError(BROKEN, res.status); // a proxy's error page, for example
        }
      },
      bytes: () => body,
    };
  } catch {
    throw new RequestError(slow ? TOO_SLOW : navigator.onLine === false ? OFFLINE : UNREACHABLE);
  } finally {
    clearTimeout(timer);
  }
}

/** The answer's JSON, or null when signed out. Any other refusal is a RequestError. */
export async function getJson<T>(path: string, init?: RequestInit): Promise<T | null> {
  const answer = await request(path, init);
  if (answer.status === 409) throw new RequestError(SOMEBODY_ELSE, 409);
  if (answer.status === 401) return null;
  if (!answer.ok) throw new RequestError(BROKEN, answer.status);
  return answer.json<T>();
}

/**
 * Names the user a page is showing, for what must not be done as anyone else: another
 * tab may have signed in as somebody else since. The server then answers 409.
 */
export const actingAs = (userId: number) => ({ [ACTING_AS]: String(userId) });
export const SOMEBODY_ELSE = "Somebody else has signed in to aSigner in this browser since this page was opened.";

/** What to tell the user about something that was thrown. */
export const problem = (error: unknown) => (error instanceof RequestError ? error.message : BROKEN);
