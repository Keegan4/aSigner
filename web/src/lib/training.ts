/**
 * Client for the training page's API (server/app/routes/training.py).
 *
 * No sign-in: requests carry the shared access code and this browser's own random
 * contributor token, both kept in localStorage. The server stores only a hash of
 * the token, so takes can be counted and undone per browser without an account.
 */

import { request, RequestError, UPLOAD_TIMEOUT_MS } from "@/lib/request";
import { type NewTake, randomId, type SavedTake } from "@/lib/takes";

export type TrainingSign = {
  label: string;
  description: string;
  source: "lesson" | "custom" | "idle";
  /** Takes from everyone. */
  total: number;
  /** Takes from this browser. */
  mine: number;
  /** False when the server's sign model has not learnt it; null when there is no model to ask. */
  can_score: boolean | null;
};

const CODE_KEY = "asigner.training.code";
const TOKEN_KEY = "asigner.training.contributor";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private windows may refuse storage; the page still works for this visit.
  }
}

let sessionToken: string | null = null;

/** This browser's contributor token, made on first use. */
export function contributorToken(): string {
  sessionToken ??= read(TOKEN_KEY);
  if (!sessionToken) {
    sessionToken = randomId();
    write(TOKEN_KEY, sessionToken);
  }
  return sessionToken;
}

export const savedAccessCode = () => read(CODE_KEY) ?? "";
export const saveAccessCode = (code: string) => write(CODE_KEY, code || null);

/** A refusal is a RequestError with the server's own words; status 403 means the access code is wrong or missing. */
async function call<T>(code: string, path: string, init: RequestInit = {}, timeoutMs?: number): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("X-Contributor", contributorToken());
  if (code) headers.set("X-Training-Code", code);
  const res = await request(`/api/training${path}`, { ...init, headers }, timeoutMs);
  if (!res.ok) {
    let detail = `The server answered ${res.status}.`;
    try {
      const body = res.json<{ detail?: unknown } | null>();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      // Not JSON: keep the status line.
    }
    throw new RequestError(detail, res.status);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const listSigns = (code: string) => call<TrainingSign[]>(code, "/signs");

export const addSign = (code: string, label: string, description: string) =>
  call<{ label: string; description: string }>(code, "/signs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, description }),
  });

export const removeSign = (code: string, label: string) =>
  call<void>(code, `/signs/${encodeURIComponent(label)}`, { method: "DELETE" });

export const saveTake = (code: string, { take, label, fps, frames }: NewTake) =>
  call<SavedTake>(code, `/samples?${new URLSearchParams({ label, fps: fps.toFixed(2), take })}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: frames,
  }, UPLOAD_TIMEOUT_MS);

export const deleteTake = (code: string, id: SavedTake["id"]) =>
  call<void>(code, `/samples/${id}`, { method: "DELETE" });

/** For a take of which nobody knows whether it was stored. */
export const discardTake = (code: string, take: string) =>
  call<void>(code, `/samples?${new URLSearchParams({ take })}`, { method: "DELETE" });
