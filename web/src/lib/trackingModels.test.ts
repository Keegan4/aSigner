import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const FETCHED = join("public", "mediapipe", "models");

/** `npm install`'s script in a folder of its own. In place of Google the models that are here already, but for one that never comes. */
function install(folder: string) {
  cpSync("scripts/mediapipe.mjs", join(folder, "scripts", "mediapipe.mjs"));
  mkdirSync(join(folder, "node_modules/@mediapipe/tasks-vision/wasm"), { recursive: true });
  const google = join(folder, "google.mjs");
  writeFileSync(
    google,
    `import { readFileSync } from "node:fs";
     setInterval(() => {}, 1000);
     globalThis.fetch = async (url) => {
       if (url.includes("hand_landmarker")) return new Promise(() => {});
       return new Response(readFileSync(${JSON.stringify(join(process.cwd(), FETCHED))} + url.split("mediapipe-models")[1]));
     };`,
  );
  const env = { ...process.env, MEDIAPIPE_BROTLI: "1" };
  return spawn(process.execPath, ["--import", pathToFileURL(google).href, join(folder, "scripts", "mediapipe.mjs")], { env });
}

it("has models of our own only once all of them have come", async () => {
  expect(existsSync(FETCHED), "npm install could not fetch the models: node scripts/mediapipe.mjs").toBe(true);
  const folder = mkdtempSync(join(tmpdir(), "asigner-install-"));
  const script = install(folder);
  try {
    const written = () => readdirSync(folder, { recursive: true }).filter((name) => String(name).endsWith(".task.br"));
    await expect.poll(written, { timeout: 15_000 }).toHaveLength(2);
    expect(existsSync(join(folder, FETCHED))).toBe(false); // next.config.ts goes by this, also when it is broken off now
  } finally {
    script.kill("SIGKILL");
    rmSync(folder, { recursive: true, force: true });
  }
}, 20_000);
