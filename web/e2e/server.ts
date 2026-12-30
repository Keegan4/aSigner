import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, API_PORT, WEB } from "./ports";

export type Seed = {
  translations?: number;
  /** Glosses due for review, the longest overdue first. */
  due?: string[];
  /** Glosses practised and not due yet. */
  tried?: string[];
  /** Sign, days ago, passed, and what it was read as; without that, as one from before it was kept. */
  attempts?: [sign: string, daysAgo: number, passed: boolean, readAs?: string][];
  /** Takes on /record by sign; "*" is for every sign not named. */
  clips?: Record<string, number>;
  /** Signs the model knows besides A to C and E to J. It never sees them. */
  learnt?: string[];
};

/** The Python server (server.py), which a test may stop and start again. */
export class ApiServer {
  private readonly dir = mkdtempSync(join(tmpdir(), "asigner-e2e-"));
  private process: ChildProcess | null = null;

  async start() {
    const child = spawn(process.env.PYTHON ?? "python", [join(__dirname, "server.py"), String(API_PORT)], {
      stdio: "inherit",
      env: {
        ...process.env,
        DATABASE_URL: `sqlite:///${join(this.dir, "e2e.db")}`,
        FRONTEND_URL: WEB,
        GOOGLE_CLIENT_ID: "e2e", // offered, and never reached
        GOOGLE_CLIENT_SECRET: "e2e",
        DEV_LOGIN: "true",
        TRAINING_ACCESS_CODE: "e2e",
        CLIPS_DIR: join(this.dir, "clips"),
      },
    });
    this.process = child;
    const deadline = Date.now() + 30_000;
    while (!(await fetch(`${API}/api/ready`).catch(() => null))?.ok) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error("The API server did not start.");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Ends it at once, as a crash would. */
  async stop() {
    const child = this.process;
    this.process = null;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGKILL");
    await gone;
  }

  async dispose() {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }

  private async post(path: string, body?: object) {
    const response = await fetch(`${API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  }

  /** Leaves the dev user with this and nothing else. */
  reset(seed: Seed = {}) {
    return this.post("/e2e/reset", { translations: 0, ...seed });
  }

  /** While held, finished sentences wait for their text. */
  sentences(state: "hold" | "write") {
    return this.post(`/e2e/sentences/${state}`);
  }
}
