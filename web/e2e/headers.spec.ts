import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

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
