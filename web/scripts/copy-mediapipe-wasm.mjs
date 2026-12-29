// Copies the MediaPipe WASM runtime into public/ so it is served locally
// instead of from a CDN, and compresses it. Runs on `npm install`.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const to = join(root, "public", "mediapipe", "wasm");

rmSync(to, { recursive: true, force: true }); // or files of another version would stay
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });

// next.config.ts serves these to browsers that take them. Next itself has only gzip, which makes the runtime
// 4.1 MB; this makes it 3.3, and 2.8 at 11, which takes a minute and is what the Docker image does.
const quality = Number(process.env.MEDIAPIPE_BROTLI ?? 9);
await Promise.all(
  readdirSync(to).map(async (name) => {
    const file = readFileSync(join(to, name));
    const params = {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
      [constants.BROTLI_PARAM_SIZE_HINT]: file.length,
    };
    writeFileSync(join(to, `${name}.br`), await promisify(brotliCompress)(file, { params }));
  }),
);
console.log("MediaPipe WASM copied to public/mediapipe/wasm");
