import { describe, expect, it } from "vitest";
import { shortcutFor } from "./shortcuts";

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

  it.each(["input", "textarea", "select", "button"])("leaves keys aimed at a %s alone", (tag) => {
    expect(press(" ", { target: inside(tag) })).toBeNull();
  });

  it("leaves Enter to a link, which has no use for other keys", () => {
    expect(press("Enter", { target: inside("a") })).toBeNull();
    expect(press("n", { target: inside("a") })).toBe("n");
  });

  it.each(["ctrlKey", "metaKey", "altKey", "shiftKey", "repeat", "defaultPrevented"])("ignores a press with %s", (flag) => {
    expect(press("r", { [flag]: true })).toBeNull();
  });
});
