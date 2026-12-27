/** The parts of a KeyboardEvent this needs. */
type KeyPress = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented" | "target"
>;

const CONTROLS = "input, textarea, select, button, summary, video, [contenteditable]";

/**
 * The name of the shortcut a key press stands for ("space", "enter", "n", "1"),
 * or null when it is not one: a key aimed at a control on the page is left to
 * it, a key held with a modifier belongs to the browser, and a key held down
 * counts once.
 */
export function shortcutFor(e: KeyPress): string | null {
  if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  const target = e.target as Partial<Element> | null;
  if (target?.closest?.(CONTROLS)) return null;
  if (e.key === "Enter" && target?.closest?.("a")) return null; // follows the link; other keys mean nothing to it
  return e.key === " " ? "space" : e.key.toLowerCase();
}
