/** The parts of a KeyboardEvent this needs. */
type KeyPress = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "defaultPrevented" | "target"
>;

// These use most keys themselves: typing, picking from a list, moving through a video.
const FIELDS = "input:not([type=checkbox]), textarea, select, video, [contenteditable]";
// These only answer to Space and Enter. One keeps the focus after a click, so
// other keys must still work there: N after clicking Record, for example.
const PRESSED = "button, summary, input[type=checkbox]";

/**
 * The name of the shortcut a key press stands for ("space", "enter", "n", "1"),
 * or null when it is not one: a key that means something to the focused control
 * is left to it, a key held with a modifier belongs to the browser, and a key held down
 * counts once.
 */
export function shortcutFor(e: KeyPress): string | null {
  if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  const target = e.target as Partial<Element> | null;
  if (target?.closest?.(FIELDS)) return null;
  if ((e.key === " " || e.key === "Enter") && target?.closest?.(PRESSED)) return null;
  if (e.key === "Enter" && target?.closest?.("a")) return null; // follows the link
  return e.key === " " ? "space" : e.key.toLowerCase();
}

/** Whether a name from `shortcutFor` is a letter, a number or a sign, and not a key such as Space or Escape. */
export const isCharacter = (name: string) => [...name].length === 1;
