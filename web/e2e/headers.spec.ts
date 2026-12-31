import { existsSync } from "node:fs";
import { readFile, utimes } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { version } from "../node_modules/@mediapipe/tasks-vision/package.json";
import { TRACKING_FILES } from "../src/lib/trackingAhead";
import { WEB } from "./ports";
import { expect, test } from "./test";

test("pages and files carry the security headers", async ({ request }) => {
  for (const path of ["/", "/lessons/alphabet/practice", "/mediapipe/wasm/vision_wasm_internal.js"]) {
    const headers = (await request.get(path)).headers();
    expect.soft(headers["permissions-policy"], path).toContain("camera=(self)");
    expect.soft(headers["x-content-type-options"], path).toBe("nosniff");
    expect.soft(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin");
    expect.soft(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
  }
});

// The camera itself is made up in these tests, so what the real one needs is asked for here.
test("they leave the camera and the hand tracker's files usable", async ({ page }) => {
  await page.goto("/check");
  const allowed = await page.evaluate(async () => {
    const policy = (document as unknown as { featurePolicy: { allowsFeature(name: string): boolean } }).featurePolicy;
    const script = document.createElement("script");
    script.src = "/mediapipe/wasm/vision_wasm_internal.js";
    const loaded = new Promise((resolve) => {
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
    });
    document.head.append(script);
    const wasm = await WebAssembly.compileStreaming(fetch("/mediapipe/wasm/vision_wasm_internal.wasm"));
    return {
      camera: policy.allowsFeature("camera"),
      microphone: policy.allowsFeature("microphone"),
      script: await loaded,
      wasm: wasm instanceof WebAssembly.Module,
    };
  });
  expect(allowed).toEqual({ camera: true, microphone: false, script: true, wasm: true });
});

test("the hand tracker's files are fetched again after an upgrade, but not after each deployment", async ({ request }) => {
  const name = "vision_wasm_internal.js";
  const path = `/mediapipe/wasm/${name}`;
  const { etag, "last-modified": date, "cache-control": caching } = (await request.get(path)).headers();
  expect(caching).toBe("public, max-age=0"); // asked about each time

  // Building again copies the files, which gives them a new date.
  const later = new Date(Date.now() + 60_000);
  await utimes(join(__dirname, "../public/mediapipe/wasm", name), later, later);
  const ask = async (etag: string) =>
    (await request.get(path, { headers: { "If-None-Match": etag, "If-Modified-Since": date } })).status();
  expect(await ask(etag)).toBe(304);
  expect(etag).toContain(version);
  expect(await ask(etag.replace(version, "0.0.1"))).toBe(200);
});

test("the hand tracker's files come well compressed to browsers that take it, and as they are to others", async ({ request }) => {
  for (const [name, type] of [
    ["vision_wasm_internal.js", "text/javascript; charset=utf-8"],
    ["vision_wasm_internal.wasm", "application/wasm"],
  ]) {
    const get = (encoding: string) => request.get(`/mediapipe/wasm/${name}`, { headers: { "Accept-Encoding": encoding } });
    const [small, plain] = [await get("gzip, deflate, br, zstd"), await get("identity")];
    expect(small.headers()).toMatchObject({ "content-encoding": "br", "content-type": type, vary: "Accept-Encoding" });
    expect(plain.headers()).not.toHaveProperty("content-encoding");
    expect(Number(small.headers()["content-length"])).toBeLessThan((await plain.body()).length / 4);
    expect((await small.body()).equals(await plain.body())).toBe(true); // unpacked by Playwright
    expect(small.headers().etag).toBe(plain.headers().etag);
  }
});

test("the hand tracker's models come from here, compressed, and are kept for good", async ({ request }) => {
  const folder = join(__dirname, "../public/mediapipe/models");
  expect(existsSync(folder), "npm install could not fetch the models: node scripts/mediapipe.mjs").toBe(true);
  for (const url of TRACKING_FILES.filter((file) => file.endsWith(".task"))) {
    const path = url.split("mediapipe-models").at(-1)!;
    const get = (encoding: string) => request.get(`/mediapipe/models${path}`, { headers: { "Accept-Encoding": encoding } });
    const [small, plain] = [await get("gzip, deflate, br, zstd"), await get("identity")];
    expect(small.headers()).toMatchObject({ "content-encoding": "br", vary: "Accept-Encoding" });
    expect(plain.headers()).not.toHaveProperty("content-encoding");
    for (const answer of [small, plain]) {
      expect(answer.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect((await answer.body()).equals(await readFile(folder + path))).toBe(true); // unpacked by Playwright
    }
  }
});

test("another site cannot show the app in a frame", async ({ page, consoleErrors }) => {
  const other = createServer((_, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<iframe src="${WEB}/"></iframe>`);
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  try {
    await page.goto(`http://127.0.0.1:${(other.address() as AddressInfo).port}/`);
    await expect.poll(() => consoleErrors.join()).toContain("frame-ancestors 'none'");
    consoleErrors.length = 0;
  } finally {
    other.close();
  }
});
