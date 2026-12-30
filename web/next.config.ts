import { existsSync, readFileSync } from "node:fs";

import type { NextConfig } from "next";

// The FastAPI server. Proxying /api through Next keeps the session cookie same-origin.
const apiUrl = process.env.API_URL ?? "http://localhost:8000";

// The browser tests (playwright.config.ts) get a build of their own, with a made-up camera
// and practice that is mocked or real as each test asks.
const e2e = process.env.E2E === "1";

// On pages and files. Next leaves answers of the API it passes on as they are.
const SECURITY_HEADERS = [
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // No script-src: the pages are built ahead of time with inline scripts, which cannot carry a
  // nonce, and allowing every inline script would leave it guarding nothing.
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
];

// The hand tracker's runtime (scripts/mediapipe.mjs). Its file names have no version, so
// browsers ask each time whether theirs is still right. Next would answer by the files' dates, which
// every build changes, and have all 4 MB fetched again after each deployment.
const mediapipe = JSON.parse(readFileSync("node_modules/@mediapipe/tasks-vision/package.json", "utf8")) as {
  version: string;
};
/** Which of them are there compressed as well, for browsers that take that (all, over HTTPS): much smaller than Next's gzip. */
const RUNTIME = "/mediapipe/wasm/:file(\\w+\\.EXT)";
const COMPRESSED = { js: "text/javascript; charset=utf-8", wasm: "application/wasm" };
const compressed = existsSync("public/mediapipe/wasm/vision_wasm_internal.wasm.br") ? Object.entries(COMPRESSED) : [];
/** Its models, which have their version in the path, so that browsers may keep them for good. */
const MODEL = "/mediapipe/models/:path*/:file(\\w+\\.task)";
const ownModels = existsSync("public/mediapipe/models");
const TAKES_BROTLI = [{ type: "header" as const, key: "accept-encoding", value: ".*\\bbr\\b.*" }];

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_OWN_MODELS: ownModels ? "1" : "" }, // lib/trackingModels.ts
  ...(e2e && { distDir: ".next-e2e", typescript: { tsconfigPath: "e2e/tsconfig.json" } }),
  // For the image: .next/standalone is a server with only the modules it uses.
  ...(process.env.STANDALONE === "1" && { output: "standalone" as const }),
  cacheComponents: true,
  // A link followed while offline waits for the connection. Without this the browser leaves
  // the app for an error page of its own, unless the page had been prefetched.
  // The servers of the browser tests share a build, which one of them would else write to while another reads.
  experimental: { useOffline: true, ...(e2e && { isrFlushToDisk: false }) },
  partialPrefetching: true,
  turbopack: {
    ...(e2e && { resolveAlias: {
        "@/components/camera/CameraTracker": "./e2e/FakeTracker.tsx",
        "@/lib/tracking/landmarkers": "./e2e/fakeLandmarkers.ts",
        "@/lib/practiceMode": "./e2e/practiceMode.ts",
      },
    }),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/mediapipe/wasm/:file*",
        headers: [
          { key: "ETag", value: `W/"${mediapipe.version}"` },
          // Next compares this as well, so it must never differ.
          { key: "Last-Modified", value: "Thu, 01 Jan 1970 00:00:00 GMT" },
          { key: "Vary", value: "Accept-Encoding" },
        ],
      },
      {
        source: MODEL,
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Content-Type", value: "application/octet-stream" },
          { key: "Vary", value: "Accept-Encoding" },
        ],
      },
      { source: MODEL, has: TAKES_BROTLI, headers: [{ key: "Content-Encoding", value: "br" }] },
      ...compressed.map(([ext, type]) => ({
        source: RUNTIME.replace("EXT", ext),
        has: TAKES_BROTLI,
        headers: [
          { key: "Content-Encoding", value: "br" },
          { key: "Content-Type", value: type },
        ],
      })),
    ];
  },
  async rewrites() {
    const api = e2e
      ? // Each worker of the browser tests has an API server of its own (e2e/ports.ts).
        Array.from({ length: 10 }, (_, worker) => ({
          source: "/api/:path*",
          has: [{ type: "header" as const, key: "host", value: `[^:]+:310${worker}` }],
          destination: `http://localhost:810${worker}/api/:path*`,
        }))
      : [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
    return {
      beforeFiles: [
        ...compressed.map(([ext]) => ({
          source: RUNTIME.replace("EXT", ext),
          has: TAKES_BROTLI,
          destination: "/mediapipe/wasm/:file.br",
        })),
        ...(ownModels ? [{ source: MODEL, has: TAKES_BROTLI, destination: "/mediapipe/models/:path*/:file.br" }] : []),
      ],
      afterFiles: api,
      fallback: [],
    };
  },
};

export default nextConfig;
