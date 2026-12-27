"use client";

import { useMemo, useState } from "react";

import { TakeRecorder } from "@/components/camera/TakeRecorder";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import type { TakeStore } from "@/hooks/useTakes";
import { getJson, type Lesson, type LessonSummary, type Me } from "@/lib/api";
import { request, RequestError, UPLOAD_TIMEOUT_MS } from "@/lib/request";
import { IDLE_LABEL, type SavedTake, type TakeSign, TARGET_PER_SIGN } from "@/lib/takes";

/** Every sign there is and how many takes each has; null when signed out. */
async function load(): Promise<TakeSign[] | null> {
  const everySign = async () => {
    const lessons = (await getJson<LessonSummary[]>("/api/lessons")) ?? [];
    const loaded = await Promise.all(
      lessons.map((l) => getJson<Lesson>(`/api/lessons/${encodeURIComponent(l.slug)}`)),
    );
    return loaded.flatMap((lesson) => lesson?.signs ?? []);
  };
  const [me, signs, counts] = await Promise.all([
    getJson<Me>("/api/me"),
    everySign(),
    getJson<Record<string, number>>("/api/clips/counts"),
  ]);
  // A sign may be in more than one lesson. Nothing says whether the model knows
  // "No sign", but it cannot be trained without it.
  const learnt = new Map(signs.map((s) => [s.gloss, s.can_score]));
  learnt.set(IDLE_LABEL, null);
  return me && [...learnt].map(([label, learnt]) => ({ label, learnt, takes: counts?.[label] ?? 0 }));
}

async function ask(path: string, init: RequestInit, timeoutMs?: number) {
  const answer = await request(`/api/clips${path}`, init, timeoutMs);
  if (!answer.ok) throw new RequestError(`The server answered ${answer.status}.`, answer.status);
  return answer;
}

/** Records short labelled landmark clips for training. Nothing but landmarks is uploaded. */
export function Recorder() {
  const { state, setData, retry } = useLoad(load);
  const [selected, setSelected] = useState<string | null>(null);
  const store = useMemo<TakeStore>(
    () => ({
      save: async ({ take, label, fps, frames: body }) => {
        const query = new URLSearchParams({ label, fps: fps.toFixed(2), take });
        const headers = { "Content-Type": "application/octet-stream" };
        return (await ask(`?${query}`, { method: "POST", headers, body }, UPLOAD_TIMEOUT_MS)).json<SavedTake>();
      },
      discard: async ({ take }) => {
        await ask(`?${new URLSearchParams({ take })}`, { method: "DELETE" });
      },
      remove: async (take) => {
        await ask(`/${take.label}/${take.id}`, { method: "DELETE" });
      },
      count: (label, by) =>
        setData((signs) => signs && signs.map((s) => (s.label === label ? { ...s, takes: s.takes + by } : s))),
    }),
    [setData],
  );

  const signs = state.status === "ready" ? state.data : null;
  return (
    <Shell back="/" backLabel="Lessons" title="Record training clips" width="default">
      {state.status === "loading" ? (
        <LoadingBlock lines={4} />
      ) : state.status === "error" ? (
        <ServerUnreachable message={state.message} onRetry={retry} />
      ) : !signs ? (
        <SignInPrompt to="record training clips" />
      ) : (
        <TakeRecorder
          signs={signs}
          selected={selected}
          onSelect={setSelected}
          store={store}
          countText={(sign) => `${sign.takes} of ${TARGET_PER_SIGN} for this sign`}
          privacy="Only landmark coordinates are saved; no video leaves this tab."
        />
      )}
    </Shell>
  );
}
