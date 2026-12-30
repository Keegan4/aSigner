/**
 * An on/off setting remembered in localStorage. Storage can be missing or
 * refuse (private windows, blocked cookies); the setting then lasts until the
 * page is reloaded.
 */
export type StoredFlag = {
  get(): boolean;
  set(on: boolean): void;
  subscribe(onChange: () => void): () => void;
};

/** Somebody with an account has used this browser. Only that is kept, not who. */
export const SIGNED_IN_BEFORE = "signed-in-before";
/**
 * Somebody was signed in when this browser last heard. So a page may ask for what is theirs together with who they
 * are, which for everybody else would only be refused.
 */
export const SIGNED_IN_LATELY = "signed-in-lately";

const flags = new Map<string, StoredFlag>();

/** The one flag for `name`, so every place that shows it changes together. */
export function storedFlag(name: string, fallback: boolean): StoredFlag {
  const known = flags.get(name);
  if (known) return known;
  const key = `asigner.${name}`;
  const listeners = new Set<() => void>();
  let value: boolean | null = null;
  const flag: StoredFlag = {
    get() {
      if (value === null) {
        let saved: string | null = null;
        try {
          saved = localStorage.getItem(key);
        } catch {}
        value = saved === "1" ? true : saved === "0" ? false : fallback;
      }
      return value;
    },
    set(on) {
      value = on;
      try {
        localStorage.setItem(key, on ? "1" : "0");
      } catch {}
      listeners.forEach((l) => l());
    },
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
  // Another tab has changed it: this one may be about to say that progress is kept of an account deleted there.
  globalThis.window?.addEventListener("storage", (e) => {
    if (e.key !== key) return;
    value = null;
    listeners.forEach((l) => l());
  });
  flags.set(name, flag);
  return flag;
}
