/** Scrolls no further than it takes to have all of an element on screen, and not at all if it is already. */
export function bringIntoView(element: HTMLElement | null) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  element?.scrollIntoView({ block: "nearest", behavior: still ? "instant" : "smooth" });
}
