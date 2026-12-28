"use client";

import { use, useState, useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * What the server put into the page's HTML, on a page that came as such. Null on one that was moved to
 * from another: that asks the API at once, sooner than Next's server could have done it.
 */
export function useAhead<T>(ahead: Promise<T>): T | null {
  const fromHtml = useSyncExternalStore(never, () => false, () => true);
  const [first] = useState(fromHtml ? use(ahead) : null);
  return first;
}
