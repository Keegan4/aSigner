/**
 * Carries the news that the server refused to act because somebody else, or nobody, is
 * signed in now, from wherever a request or socket meets it to the header.
 */
const listeners = new Set<() => void>();

export const otherUserSeen = () => listeners.forEach((listener) => listener());

/** Returns what stops listening. */
export function onOtherUser(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
