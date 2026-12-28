"use client";

import { useEffect, useId, useRef, useState } from "react";

import { ClipReplay } from "@/components/record/ClipReplay";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Deletable } from "@/components/ui/Deletable";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconRecord } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { InSight, LoadingBlock, ServerUnreachable, SignInPrompt, SomebodyElse } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { getJson } from "@/lib/api";
import { type Clip, type ClipPage, fetchClips, lengthText } from "@/lib/clips";
import { visibleMain } from "@/lib/focusMain";
import { actingAs, request, RequestError, withMe } from "@/lib/request";
import { signName } from "@/lib/takes";

type Sign = { label: string; count: number };
type Overview = { user: number; signs: Sign[] };

/** The signed-in user and how many clips they have of each sign; null when signed out. `shown` is whose are on the page. */
async function load(shown?: number): Promise<Overview | null> {
  const now = await withMe(getJson<Record<string, number>>("/api/clips/counts"), shown);
  if (!now) return null;
  const signs = Object.entries(now.rest).map(([label, count]) => ({ label, count }));
  return { user: now.user, signs: signs.sort((a, b) => signName(a.label).localeCompare(signName(b.label), "en")) };
}

const whenText = (clip: Clip) => new Date(clip.saved_at).toLocaleString();
const clipsText = (n: number) => `${n} ${n === 1 ? "clip" : "clips"}`;

/** Every clip the user has saved on /record, by sign, to look at and to delete. */
export function ClipsView() {
  const [failed, setFailed] = useState<string | null>(null);
  /** The user whose clips these were when the server said that somebody else is signed in. */
  const [replaced, setReplaced] = useState<number | null>(null);
  const { state, setData, retry } = useLoad<Overview | null>(async (shown) => {
    const now = await load(shown?.user);
    // Said of the list before, which may have been somebody else's.
    setFailed(null);
    setReplaced(null);
    return now;
  }, { stay: true }); // with the lists that are open
  const overview = state.status === "ready" ? state.data : null;
  const [notice, setNotice] = useState("");
  const focusAfter = useRef<string | null>(null);

  // Once what was deleted is off the page, the focus goes to what took its place, or to the page.
  useEffect(() => {
    const target = focusAfter.current;
    if (target === null) return;
    focusAfter.current = null;
    const main = visibleMain();
    (main?.querySelector<HTMLElement>(`[data-delete-id="${target}"]`) ?? main)?.focus();
  }, [state]);

  const user = overview?.user ?? 0;

  /** Resolves true when it is gone. */
  async function remove(path: string, what: string) {
    const answer = await request(`/api/clips${path}`, { method: "DELETE", headers: actingAs(user) }).catch(() => null);
    if (answer?.status === 409) {
      setReplaced(user);
      return false;
    }
    // 404 means it is already gone, which is what was asked for.
    if (!answer || (!answer.ok && answer.status !== 404)) {
      setFailed(`${what} could not be deleted. Try again.`);
      return false;
    }
    setFailed(null);
    setReplaced(null);
    return true;
  }

  /** What to focus once a sign has gone from the list. */
  function besides(label: string) {
    const signs = overview?.signs ?? [];
    const at = signs.findIndex((s) => s.label === label);
    return (signs[at + 1] ?? signs[at - 1])?.label ?? "";
  }

  async function removeSign({ label }: Sign) {
    if (!(await remove(`?${new URLSearchParams({ label })}`, `The clips of ${signName(label)}`))) return false;
    focusAfter.current = besides(label);
    setNotice(`All clips of ${signName(label)} deleted.`);
    setData((o) => o && { ...o, signs: o.signs.filter((s) => s.label !== label) });
    return true;
  }

  async function removeClip({ label, count }: Sign, clip: Clip, next: string | undefined) {
    if (!(await remove(`/${label}/${clip.id}`, "That clip"))) return false;
    focusAfter.current = next ?? (count > 1 ? label : besides(label));
    // Named, because the same words again would not be read out.
    setNotice(`Clip from ${whenText(clip)} deleted.`);
    setData(
      (o) =>
        o && {
          ...o,
          signs: o.signs.map((s) => (s.label === label ? { ...s, count: s.count - 1 } : s)).filter((s) => s.count > 0),
        },
    );
    return true;
  }

  return (
    <Shell
      back="/record"
      backLabel="Record training clips"
      title="Your recorded clips"
      description={
        overview?.signs.length
          ? "What you saved on Record training clips: the points tracked on your hands, body and face, not video. A deleted clip is gone for good, but a model that was already trained with it stays as it is."
          : undefined
      }
    >
      {state.status === "loading" ? (
        <LoadingBlock lines={4} />
      ) : state.status === "error" ? (
        <ServerUnreachable message={state.message} onRetry={retry} />
      ) : !overview ? (
        <SignInPrompt to="see your recorded clips" />
      ) : (
        <>
          <p role="status" className="sr-only">
            {notice}
          </p>
          {replaced === user ? (
            <InSight>
              <SomebodyElse />
            </InSight>
          ) : (
            failed && (
              <InSight>
                <Callout tone="danger" role="alert">
                  {failed}
                </Callout>
              </InSight>
            )
          )}
          {overview.signs.length === 0 ? (
            <EmptyState
              icon={<IconRecord size={24} />}
              title="No clips yet."
              actions={
                <ButtonLink href="/record" variant="primary" icon={<IconRecord size={18} />}>
                  Record training clips
                </ButtonLink>
              }
            >
              Takes you save while signed in are kept here.
            </EmptyState>
          ) : (
            <ul className="flex flex-col gap-3">
              {overview.signs.map((sign) => (
                <SignClips
                  key={`${user}:${sign.label}`}
                  user={user}
                  sign={sign}
                  onDeleteAll={() => removeSign(sign)}
                  onDelete={(clip, next) => removeClip(sign, clip, next)}
                  onReplaced={() => setReplaced(user)}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </Shell>
  );
}

function SignClips({
  user,
  sign,
  onDeleteAll,
  onDelete,
  onReplaced,
}: {
  user: number;
  sign: Sign;
  onDeleteAll: () => Promise<boolean>;
  onDelete: (clip: Clip, next: string | undefined) => Promise<boolean>;
  onReplaced: () => void;
}) {
  const [open, setOpen] = useState(false);
  const list = useId();
  const name = signName(sign.label);
  return (
    <Card as="li" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="flex items-baseline gap-3 font-semibold">
          {name}
          <span className="text-sm font-normal text-muted tabular-nums">{clipsText(sign.count)}</span>
        </h2>
        <Deletable
          name={`all clips of ${name}`}
          text="Delete all"
          question={sign.count === 1 ? "Delete it for good?" : `Delete all ${sign.count} for good?`}
          focusId={sign.label}
          onDelete={onDeleteAll}
        >
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-controls={open ? list : undefined}
            aria-label={`${open ? "Hide" : "Show"} clips of ${name}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide" : "Show"}
          </Button>
        </Deletable>
      </div>
      {open && (
        <div id={list}>
          <ClipList user={user} label={sign.label} onDelete={onDelete} onReplaced={onReplaced} />
        </div>
      )}
    </Card>
  );
}

function ClipList({
  user,
  label,
  onDelete,
  onReplaced,
}: {
  user: number;
  label: string;
  onDelete: (clip: Clip, next: string | undefined) => Promise<boolean>;
  onReplaced: () => void;
}) {
  const { state, setData, retry } = useLoad<ClipPage | null>(
    (page) => fetchClips(user, label, { shown: page?.clips.length }),
    { stay: true }, // with the further ones that were loaded
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const items = useRef<HTMLUListElement>(null);
  const firstNew = useRef<string | null>(null);

  // Reading goes on from the first new row, or from the page when there was none.
  useEffect(() => {
    if (firstNew.current === null) return;
    (items.current?.querySelector<HTMLElement>(`[data-clip-id="${firstNew.current}"]`) ?? visibleMain())?.focus();
    firstNew.current = null;
  }, [state]);

  if (state.status === "loading") return <LoadingBlock label="Loading the clips…" lines={2} />;
  if (state.status === "error") return <ServerUnreachable message={state.message} onRetry={retry} />;
  if (!state.data) return <SignInPrompt to="see your recorded clips" />;
  const { clips, next } = state.data;

  async function more(before: string) {
    setLoadingMore(true);
    try {
      const page = await fetchClips(user, label, { before });
      setFailed(false);
      firstNew.current = page?.clips[0]?.id ?? "";
      setData((p) => page && (p?.next === before ? { clips: [...p.clips, ...page.clips], next: page.next } : p));
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) onReplaced();
      else setFailed(true);
    }
    setLoadingMore(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <ul ref={items} className="flex flex-col divide-y divide-line border-t border-line">
        {clips.map((clip, i) => {
          const when = whenText(clip);
          const name = `clip of ${signName(label)} from ${when}`;
          const shown = playing === clip.id;
          return (
            <li key={clip.id} data-clip-id={clip.id} tabIndex={-1} className="flex flex-col gap-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <p className="text-sm">
                  <time dateTime={clip.saved_at}>{when}</time>
                  <span className="text-muted"> · {lengthText(clip)}</span>
                </p>
                <Deletable
                  name={name}
                  focusId={clip.id}
                  onDelete={async () => {
                    const gone = await onDelete(clip, (clips[i + 1] ?? clips[i - 1])?.id);
                    if (gone) setData((p) => p && { ...p, clips: p.clips.filter((c) => c.id !== clip.id) });
                    return gone;
                  }}
                >
                  {clip.frames !== null && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-expanded={shown}
                      aria-label={`${shown ? "Close" : "Replay"} ${name}`}
                      onClick={() => setPlaying(shown ? null : clip.id)}
                    >
                      {shown ? "Close" : "Replay"}
                    </Button>
                  )}
                </Deletable>
              </div>
              {shown && <ClipReplay user={user} label={label} clip={clip} />}
            </li>
          );
        })}
      </ul>
      {failed && (
        <Callout tone="danger" role="alert">
          More clips could not be loaded. Try again.
        </Callout>
      )}
      {next && (
        <Button size="sm" className="self-center" loading={loadingMore} onClick={() => more(next)}>
          Show more
        </Button>
      )}
    </div>
  );
}
