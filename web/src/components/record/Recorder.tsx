"use client";

import { useMemo, useState } from "react";

import { TakeRecorder } from "@/components/camera/TakeRecorder";
import { ButtonLink } from "@/components/ui/Button";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import type { TakeStore } from "@/hooks/useTakes";
import { getJson, type Lesson, type LessonSummary, type Me } from "@/lib/api";
import { actingAs, request, RequestError, SOMEBODY_ELSE, UPLOAD_TIMEOUT_MS } from "@/lib/request";
import { IDLE_LABEL, type SavedTake, type TakeSign, TARGET_PER_SIGN, TOO_MANY_TAKES } from "@/lib/takes";

/** The signed-in user, every sign there is and how many takes they have of each; null when signed out. */
async function load(): Promise<{ user: number; signs: TakeSign[] } | null> {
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
  return (
    me && {
      user: me.id,
      signs: [...learnt].map(([label, learnt]) => ({ label, learnt, takes: counts?.[label] ?? 0 })),
    }
  );
}

const TOO_MANY_TEXT = "You have as many takes of this sign as can be kept. Record another sign, or delete some first.";

async function ask(path: string, init: RequestInit, timeoutMs?: number) {
  const answer = await request(`/api/clips${path}`, init, timeoutMs);
  if (answer.status === 409) throw new RequestError(SOMEBODY_ELSE, 409);
  if (answer.status === TOO_MANY_TAKES) throw new RequestError(TOO_MANY_TEXT, TOO_MANY_TAKES);
  if (!answer.ok) throw new RequestError(`The server answered ${answer.status}.`, answer.status);
  return answer;
}

/** Records short labelled landmark clips for training. Nothing but landmarks is uploaded. */
export function Recorder() {
  const { state, setData, retry } = useLoad(load, { stay: true }); // with the takes that wait to be saved
  const loaded = state.status === "ready" ? state.data : null;
  const user = loaded?.user ?? 0;
  const [selected, setSelected] = useState<string | null>(null);
  const store = useMemo<TakeStore>(
    () => ({
      save: async ({ take, label, fps, frames: body }) => {
        const query = new URLSearchParams({ label, fps: fps.toFixed(2), take });
        const headers = { "Content-Type": "application/octet-stream", ...actingAs(user) };
        return (await ask(`?${query}`, { method: "POST", headers, body }, UPLOAD_TIMEOUT_MS)).json<SavedTake>();
      },
      discard: async ({ take }) => {
        await ask(`?${new URLSearchParams({ take })}`, { method: "DELETE", headers: actingAs(user) });
      },
      remove: async (take) => {
        await ask(`/${take.label}/${take.id}`, { method: "DELETE", headers: actingAs(user) });
      },
      count: (label, by) =>
        setData(
          (d) => d && { ...d, signs: d.signs.map((s) => (s.label === label ? { ...s, takes: s.takes + by } : s)) },
        ),
      recount: async () => {
        const counts = await getJson<Record<string, number>>("/api/clips/counts", { headers: actingAs(user) }).catch(() => null);
        if (counts) setData((d) => d && { ...d, signs: d.signs.map((s) => ({ ...s, takes: counts[s.label] ?? 0 })) });
      },
    }),
    [setData, user],
  );

  return (
    <Shell
      back="/"
      backLabel="Lessons"
      title="Record training clips"
      width="default"
      actions={loaded ? <ButtonLink href="/record/clips">Your recorded clips</ButtonLink> : undefined}
    >
      {state.status === "loading" ? (
        <LoadingBlock lines={4} />
      ) : state.status === "error" ? (
        <ServerUnreachable message={state.message} onRetry={retry} />
      ) : !loaded ? (
        <SignInPrompt to="record training clips" />
      ) : (
        <TakeRecorder
          key={user} // the takes of whoever was here before are not for the next to save or delete
          signs={loaded.signs}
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
