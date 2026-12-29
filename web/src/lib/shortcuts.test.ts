import { describe, expect, it } from "vitest";
import { isCharacter, shortcutFor } from "./shortcuts";

const press = (key: string, more: object = {}) =>
  shortcutFor({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    target: null,
    ...more,
  });

/** Something inside (or not inside) an element that `selector` names. */
const inside = (tag: string | null) =>
  ({ closest: (selector: string) => (tag && selector.split(", ").includes(tag) ? {} : null) }) as unknown as EventTarget;

describe("shortcutFor", () => {
  it("names keys whatever their case", () => {
    expect([press(" "), press("Enter"), press("N"), press("r"), press("1")]).toEqual(["space", "enter", "n", "r", "1"]);
    expect(press("n", { target: inside(null) })).toBe("n");
  });

  it.each(["input:not([type=checkbox])", "textarea", "select"])("leaves every key aimed at a %s alone", (tag) => {
    expect([" ", "Enter", "n", "1"].map((key) => press(key, { target: inside(tag) }))).toEqual([null, null, null, null]);
  });

  it.each(["button", "summary", "input[type=checkbox]"])("leaves only Space and Enter to a %s", (tag) => {
    expect([" ", "Enter"].map((key) => press(key, { target: inside(tag) }))).toEqual([null, null]);
    expect(["n", "R", "1", "Escape"].map((key) => press(key, { target: inside(tag) }))).toEqual(["n", "r", "1", "escape"]);
  });

  it("leaves Enter to a link, which has no use for other keys", () => {
    expect(press("Enter", { target: inside("a") })).toBeNull();
    expect(press("n", { target: inside("a") })).toBe("n");
  });

  it.each(["ctrlKey", "metaKey", "altKey", "shiftKey", "repeat", "defaultPrevented"])("ignores a press with %s", (flag) => {
    expect(press("r", { [flag]: true })).toBeNull();
  });
});

describe("isCharacter", () => {
  it("tells letters and numbers, which can be turned off, from other keys", () => {
    expect(["n", "1", "?", "\u00e9"].map(isCharacter)).toEqual([true, true, true, true]);
    expect(["space", "enter", "escape", "arrowleft", "f1"].map(isCharacter)).toEqual(Array(5).fill(false));
  });
});
