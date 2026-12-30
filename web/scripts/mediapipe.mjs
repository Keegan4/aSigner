// Puts what the hand tracker needs into public/, so that it is served from here and not by others: MediaPipe's
// WASM runtime from its package, and the models from Google. Compresses both. Runs on `npm install`.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const to = join(root, "public", "mediapipe");

// next.config.ts serves these to browsers that take them. Next itself has only gzip, which makes the runtime
// 4.1 MB; this makes it 3.3, and 2.8 at 11, which takes a minute and is what the Docker image does. The models
// are 17.4 MB as they are, and 13.9 or 13.1 so.
const quality = Number(process.env.MEDIAPIPE_BROTLI ?? 9);

async function compress(path, file = readFileSync(path)) {
  const params = {
    [constants.BROTLI_PARAM_QUALITY]: quality,
    [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
    [constants.BROTLI_PARAM_SIZE_HINT]: file.length,
  };
  writeFileSync(`${path}.br`, await promisify(brotliCompress)(file, { params }));
}

const wasm = join(to, "wasm");
rmSync(wasm, { recursive: true, force: true }); // or files of another version would stay
mkdirSync(wasm, { recursive: true });
cpSync(join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm"), wasm, { recursive: true });
await Promise.all(readdirSync(wasm).map((name) => compress(join(wasm, name))));
console.log("MediaPipe WASM copied to public/mediapipe/wasm");

// At the same paths as at Google, version included, so that a browser may keep them for good (next.config.ts).
const GOOGLE = "https://storage.googleapis.com/mediapipe-models";
const MODELS = {
  "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task":
    "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1",
  "pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task":
    "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
  "face_landmarker/face_landmarker/float16/1/face_landmarker.task":
    "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
};
const models = join(to, "models");
// Moved to its place once all of it is there: next.config.ts looks only whether the folder is, and whoever
// breaks off the installation would else have an app that asks for models it has not.
const unfinished = `${models}.part`;
const isRight = (file, sum) => createHash("sha256").update(file).digest("hex") === sum;
const isThere = ([name, sum]) => {
  const path = join(models, name);
  return existsSync(`${path}.br`) && existsSync(path) && isRight(readFileSync(path), sum);
};

async function fetchModel([name, sum]) {
  const answer = await fetch(`${GOOGLE}/${name}`, { signal: AbortSignal.timeout(120_000) });
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  const file = Buffer.from(await answer.arrayBuffer());
  if (!isRight(file, sum)) throw new Error(`${name} is not the file it should be`);
  const path = join(unfinished, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, file);
  await compress(path, file);
}

const all = Object.entries(MODELS);
try {
  if (!all.every(isThere)) {
    rmSync(models, { recursive: true, force: true });
    rmSync(unfinished, { recursive: true, force: true });
    const tried = await Promise.allSettled(all.map(fetchModel)); // so that none is written after a failure
    for (const { status, reason } of tried) if (status === "rejected") throw reason;
    renameSync(unfinished, models);
  }
  console.log("MediaPipe models are in public/mediapipe/models");
} catch (error) {
  // All or none. Not a reason to fail: the app works with Google's too.
  rmSync(unfinished, { recursive: true, force: true });
  console.warn(`The MediaPipe models could not be fetched, so browsers will load them from Google: ${error.message}`);
  console.warn("To try again: node scripts/mediapipe.mjs, and then build the app again.");
}
