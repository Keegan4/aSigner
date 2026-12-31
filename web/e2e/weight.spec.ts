import { gzipSync } from "node:zlib";

import { expect, test } from "./test";

/**
 * How much code the pages ask for before they can be used, in KB as compressed here: most of it is Next and
 * React. Counted from the build and not timed, so it is the same on any machine. There is room for some months of
 * ordinary work, and none for a library or for another page's code.
 *
 * When this fails: see what came in with `npx next analyze`. Most often a shared module (components/ui,
 * hooks, lib) now imports something that one page needs: move that to its own file, or load it when it is first
 * shown, as components/camera/Camera.tsx does. Raise the figure only for something that is worth it on every visit
 * with a slow phone, and say in the commit what it is.
 */
const MOST_KB = { "/lessons/alphabet": 180, "/lessons/alphabet/practice": 195 };

for (const [path, most] of Object.entries(MOST_KB))
  test(`${path} asks for at most ${most} KB of code`, async ({ request }) => {
    // Without what only browsers from before modules load.
    const html = (await (await request.get(path)).text()).replace(/<script[^>]*nomodule[^>]*>/gi, "");
    const scripts = new Set(html.match(/\/_next\/static\/chunks\/[^"'\\]+\.js/g));
    expect(scripts.size).toBeGreaterThan(5); // or the address has changed, and nothing is counted
    let bytes = 0;
    for (const script of scripts) {
      const answer = await request.get(script);
      expect(answer.ok()).toBe(true);
      bytes += gzipSync(await answer.body()).length;
    }
    expect(bytes / 1024).toBeLessThan(most);
  });
