/** How many tests run at once, here on 4 cores. Each worker has servers and a database of its own. */
export const WORKERS = 9;

// Not the development ports, so the tests can run beside a server in use.
// `next.config.ts` pairs them: what is asked of 3101 under /api goes to 8101.
const WEB_PORT = 3100;
export const FIRST_API_PORT = 8100;

const worker = Number(process.env.TEST_PARALLEL_INDEX ?? 0); // set by Playwright in its workers
export const webUrl = (worker: number) => `http://localhost:${WEB_PORT + worker}`;
export const WEB = webUrl(worker);
export const API_PORT = FIRST_API_PORT + worker;
export const API = `http://localhost:${API_PORT}`;
