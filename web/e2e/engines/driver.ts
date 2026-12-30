import { type ChildProcess, spawn, spawnSync } from "node:child_process";

import { expect } from "@playwright/test";

import { WEB } from "../ports";

const PORT = 4460;
const DRIVER = `http://127.0.0.1:${PORT}`;

/** Each with a driver that speaks WebDriver, so that nothing has to be installed for npm. */
export const ENGINES = {
  Firefox: {
    driver: "geckodriver",
    args: ["--port", `${PORT}`],
    options: { "moz:firefoxOptions": { prefs: { "devtools.console.stdout.content": true } } },
    trouble: /^JavaScript error: http:|^console\.error(?!.*(resource:|RSLoader))/, // and not its own
  },
  WebKitGTK: {
    driver: "WebKitWebDriver",
    args: [`--port=${PORT}`],
    options: {
      "webkitgtk:browserOptions": { args: ["--automation", "--enable-write-console-messages-to-stdout=true"] },
    },
    trouble: /^CONSOLE.* ERROR/,
  },
};
export type Engine = keyof typeof ENGINES;

const missing = (command: string) => spawnSync("which", [command]).status !== 0;

/** What keeps the engine from being tried here, if anything does. */
export function lacks(engine: Engine) {
  if (missing(ENGINES[engine].driver)) return `there is no ${ENGINES[engine].driver} on the PATH`;
  if (!process.env.DISPLAY && missing("xvfb-run")) return "there is neither a display nor xvfb-run";
}

/** A browser window, driven over WebDriver. */
export class Browser {
  private process!: ChildProcess;
  private session = "";
  private said = "";

  constructor(readonly engine: Engine) {}

  /** WebKit's browser now and then ends as it starts, and its driver then waits for it for good. Nothing of ours is open yet. */
  async open() {
    for (let left = 2; ; left--) {
      try {
        return await this.start();
      } catch (error) {
        await this.close();
        if (!left || (error as Error).name !== "TimeoutError") throw error;
      }
    }
  }

  private async start() {
    const { driver, args, options } = ENGINES[this.engine];
    const hidden = !missing("xvfb-run"); // Firefox's own way to run unseen has no WebGL
    // A group of its own, so that whatever it starts ends with it.
    this.process = spawn(hidden ? "xvfb-run" : driver, hidden ? ["-a", driver, ...args] : args, { detached: true });
    for (const out of [this.process.stdout!, this.process.stderr!]) out.on("data", (text) => (this.said += text));
    await expect.poll(() => fetch(`${DRIVER}/status`).then((r) => r.ok, () => false), { message: `${driver} answers` }).toBe(true);
    // Nothing but this machine can be reached: no usage figures, no hand tracker fetched ahead.
    const proxy = { proxyType: "manual", httpProxy: "127.0.0.1:9", sslProxy: "127.0.0.1:9", noProxy: ["localhost"] };
    const { sessionId } = await this.call("POST", "/session", { capabilities: { alwaysMatch: { proxy, ...options } } }, 15_000);
    this.session = `/session/${sessionId}`;
  }

  async close() {
    if (this.session) await this.call("DELETE", this.session).catch(() => {});
    const { pid } = this.process;
    if (!pid) return;
    try {
      process.kill(-pid);
    } catch {} // it never got going
    // Until all of it has gone (Z: only not cleared away yet): the next one takes the same port and display, and would
    // now and then wait for good.
    const left = () => spawnSync("ps", ["-o", "stat=", "-g", `${pid}`], { encoding: "utf8" }).stdout.match(/^[^Z\s]/gm);
    await expect.poll(left, { message: `${this.engine} has gone`, timeout: 15_000 }).toBeNull();
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- whatever the page or the driver gives
  private async call(method: string, path: string, body?: object, wait?: number): Promise<any> {
    const answer = await fetch(DRIVER + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      signal: wait ? AbortSignal.timeout(wait) : undefined,
    });
    const { value } = await answer.json();
    if (!answer.ok) throw new Error(`${this.engine}: ${value.message || value.error}`);
    return value;
  }

  size(width: number, height: number) {
    return this.call("POST", `${this.session}/window/rect`, { width, height });
  }

  go(path: string) {
    return this.call("POST", `${this.session}/url`, { url: WEB + path });
  }

  back() {
    return this.call("POST", `${this.session}/back`, {});
  }

  /** Runs this in the page, as the body of a function. */
  js(script: string, ...args: unknown[]) {
    return this.call("POST", `${this.session}/execute/sync`, { script, args });
  }

  /** Waits until the page says this. */
  async see(text: RegExp) {
    const says = async () => text.test(await this.js("return document.body.innerText"));
    await expect.poll(says, { message: `the page says ${text}` }).toBe(true);
  }

  /** Clicks what is called or begins with this, in the page rather than its header, once it is there and enabled. */
  async press(name: string) {
    await (await this.find("a, button, label", name)).click();
  }

  async type(selector: string, text: string) {
    await (await this.find(selector)).type(text);
  }

  private async find(selector: string, name = "") {
    let found: Record<string, string> | null = null;
    const usable = async () => {
      found = await this.js(
        `const all = [...document.querySelectorAll(arguments[0])].filter((e) => e.getClientRects().length
          && e.innerText.trim().startsWith(arguments[1]));
        const inPage = all.filter((e) => e.closest("main"));
        const best = inPage.find((e) => e.innerText.trim() === arguments[1]) ?? inPage[0] ?? all[0];
        if (!best || best.disabled || best.ariaDisabled === "true") return null;
        // Away from the edge, where the driver would leave it: WebKit's bar for downloads comes up there, between
        // press and release if it so happens.
        best.scrollIntoView({ block: "center", behavior: "instant" });
        return best;`,
        selector,
        name,
      );
      return found !== null;
    };
    await expect.poll(usable, { message: `"${name || selector}" can be used` }).toBe(true);
    const element = `${this.session}/element/${Object.values(found!)[0]}`;
    return {
      click: () => this.call("POST", `${element}/click`, {}),
      type: (text: string) => this.call("POST", `${element}/value`, { text }),
    };
  }

  async screenshot() {
    return Buffer.from(await this.call("GET", `${this.session}/screenshot`), "base64");
  }

  /** What has gone wrong in the pages since this was last asked. */
  troubles() {
    const lines = this.said.split("\n").filter((line) => ENGINES[this.engine].trouble.test(line));
    this.said = "";
    return lines;
  }
}
