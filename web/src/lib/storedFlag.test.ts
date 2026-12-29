import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function load() {
  vi.resetModules(); // as after a page reload
  return (await import("./storedFlag")).storedFlag;
}

afterEach(() => vi.unstubAllGlobals());

describe("storedFlag", () => {
  let saved: Map<string, string>;
  beforeEach(() => {
    saved = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => saved.get(k) ?? null,
      setItem: (k: string, v: string) => saved.set(k, v),
    });
  });

  it("starts at its default and survives a reload, off as well as on", async () => {
    let flag = (await load())("debug", true);
    expect(flag.get()).toBe(true);
    expect(saved.size).toBe(0); // looking does not write
    flag.set(false);
    flag = (await load())("debug", true);
    expect(flag.get()).toBe(false);
  });

  it("falls back to its default on a value it did not write", async () => {
    saved.set("asigner.debug", "maybe");
    expect((await load())("debug", true).get()).toBe(true);
  });

  it("tells everyone showing it, until they stop listening", async () => {
    const storedFlag = await load();
    const heard = vi.fn();
    const stop = storedFlag("speak", false).subscribe(heard);
    storedFlag("speak", false).set(true);
    stop();
    storedFlag("speak", false).set(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("still works for the visit when storage refuses", async () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
    const flag = (await load())("speak", false);
    flag.set(true);
    expect(flag.get()).toBe(true);
  });
});
