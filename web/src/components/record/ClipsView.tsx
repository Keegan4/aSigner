"use client";

import { useId, useState } from "react";

import { ClipReplay } from "@/components/record/ClipReplay";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Deletable } from "@/components/ui/Deletable";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconRecord } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { useFocusAfter } from "@/hooks/useFocusAfter";
import { useLoad } from "@/hooks/useLoad";
import { useOwnList } from "@/hooks/useOwnList";
import { getJson } from "@/lib/api";
import { type Clip, type ClipPage, fetchClips, fetchUnseen, lengthText, type UnseenClip, unseenText } from "@/lib/clips";
import { timeText } from "@/lib/dates";
import { isOtherUser, withMe } from "@/lib/request";
import { signName } from "@/lib/takes";

type Sign = { label: string; count: number };
type Overview = { user: number; signs: Sign[] };

/** The signed-in user and how many clips they have of each sign; null when signed out. `shown` is whose are on the page. */
async function load(shown?: Overview): Promise<Overview | null> {
  const now = await withMe(getJson<Record<string, number>>("/api/clips/counts"), shown?.user);
  if (!now) return null;
  const signs = Object.entries(now.rest).map(([label, count]) => ({ label, count }));
  return { user: now.user, signs: signs.sort((a, b) => signName(a.label).localeCompare(signName(b.label), "en")) };
}

const whenText = (clip: Clip) => timeText(new Date(clip.saved_at));
const deleteButton = (id: string | undefined) => (id ? `[data-delete-id="${id}"]` : null);
const clipsText = (n: number) => `${n} ${n === 1 ? "clip" : "clips"}`;

/** Every clip the user has saved on /record, by sign, to look at and to delete. */
export function ClipsView() {
  const { state, setData, retry, trouble, say, remove } = useOwnList(load);
  const overview = state.status === "ready" ? state.data : null;
  const [notice, setNotice] = useState("");
  const focusAfter = useFocusAfter(state);

  /** What to focus once a sign has gone from the list. */
  function besides(label: string) {
    const signs = overview?.signs ?? [];
    const at = signs.findIndex((s) => s.label === label);
    return deleteButton((signs[at + 1] ?? signs[at - 1])?.label);
  }

  async function removeSign({ label }: Sign) {
    const query = new URLSearchParams({ label });
    if (!(await remove(`/api/clips?${query}`, `The clips of ${signName(label)} could not be deleted. Try again.`)))
      return false;
    focusAfter(besides(label));
    setNotice(`All clips of ${signName(label)} deleted.`);
    setData((o) => o && { ...o, signs: o.signs.filter((s) => s.label !== label) });
    return true;
  }

  async function removeClip({ label, count }: Sign, clip: Clip, next: string | undefined) {
    if (!(await remove(`/api/clips/${label}/${clip.id}`, "That clip could not be deleted. Try again."))) return false;
    focusAfter(next || count > 1 ? deleteButton(next ?? label) : besides(label));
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
          {trouble}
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
                  key={`${overview.user}:${sign.label}`}
                  user={overview.user}
                  sign={sign}
                  onDeleteAll={() => removeSign(sign)}
                  onDelete={(clip, next) => removeClip(sign, clip, next)}
                  onRefused={(error) => say(null, error)}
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
  onRefused,
}: {
  user: number;
  sign: Sign;
  onDeleteAll: () => Promise<boolean>;
  onDelete: (clip: Clip, next: string | undefined) => Promise<boolean>;
  /** Told when somebody else has signed in. */
  onRefused: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const list = useId();
  const name = signName(sign.label);
  return (
    <Card as="li" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="flex flex-wrap items-baseline gap-x-3 font-semibold">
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
          <ClipList user={user} label={sign.label} onDelete={onDelete} onRefused={onRefused} />
        </div>
      )}
    </Card>
  );
}

function ClipList({
  user,
  label,
  onDelete,
  onRefused,
}: {
  user: number;
  label: string;
  onDelete: (clip: Clip, next: string | undefined) => Promise<boolean>;
  /** Told when somebody else has signed in. */
  onRefused: (error: unknown) => void;
}) {
  const { state, setData, retry } = useLoad<(ClipPage & { unseen: UnseenClip[] }) | null>(
    async (page) => {
      const [list, unseen] = await Promise.all([
        fetchClips(user, label, { shown: page?.clips.length }),
        fetchUnseen(user, label).catch(() => null), // the list is of use without it
      ]);
      return list && { ...list, unseen: unseen ?? [] };
    },
    { stay: true }, // with the further ones that were loaded
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [onlyUnseen, setOnlyUnseen] = useState(false);
  const focusAfter = useFocusAfter(state);

  if (state.status === "loading") return <LoadingBlock label="Loading the clips…" lines={2} />;
  if (state.status === "error") return <ServerUnreachable message={state.message} onRetry={retry} />;
  if (!state.data) return <SignInPrompt to="see your recorded clips" />;
  const { unseen, next } = state.data;
  const only = onlyUnseen && unseen.length > 0;
  const clips: Clip[] = only ? unseen : state.data.clips;

  async function more(before: string) {
    setLoadingMore(true);
    try {
      const page = await fetchClips(user, label, { before });
      setFailed(false);
      focusAfter(page?.clips.length ? `[data-clip-id="${page.clips[0].id}"]` : null); // reading goes on there
      setData((p) => page && (p?.next === before ? { ...p, clips: [...p.clips, ...page.clips], next: page.next } : p));
    } catch (e) {
      if (isOtherUser(e)) onRefused(e);
      else setFailed(true);
    }
    setLoadingMore(false);
  }

  return (
    <div className="flex flex-col gap-3">
      {unseen.length > 0 && (
        <Switch
          checked={only}
          onChange={(e) => setOnlyUnseen(e.target.checked)}
          label={`Only those with no hand seen for most of the time (${unseen.length})`}
        />
      )}
      <ul className="flex flex-col divide-y divide-line border-t border-line">
        {clips.map((clip, i) => {
          const when = whenText(clip);
          const name = `clip of ${signName(label)} from ${when}`;
          const shown = playing === clip.id;
          const gap = unseen.find((c) => c.id === clip.id);
          return (
            <li key={clip.id} data-clip-id={clip.id} tabIndex={-1} className="flex flex-col gap-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 max-sm:[&>div:not([role=group])]:-ml-3">
                <p className="text-sm">
                  <time dateTime={clip.saved_at}>{when}</time>
                  <span className="text-muted"> · {lengthText(clip)}</span>
                  {gap && <span className="text-warning-fg">, {unseenText(gap)}</span>}
                </p>
                <Deletable
                  name={name}
                  focusId={clip.id}
                  onDelete={async () => {
                    const gone = await onDelete(clip, (clips[i + 1] ?? clips[i - 1])?.id);
                    if (gone) {
                      const others = <T extends Clip>(some: T[]) => some.filter((c) => c.id !== clip.id);
                      setData((p) => p && { ...p, clips: others(p.clips), unseen: others(p.unseen) });
                    }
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
      {next && !only && (
        <Button size="sm" className="self-center" loading={loadingMore} onClick={() => more(next)}>
          Load more
        </Button>
      )}
    </div>
  );
}
