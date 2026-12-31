"use client";

import { memo, useEffect, useRef, useState } from "react";

import { SentenceActions } from "@/components/translate/SentenceActions";
import { SignsRead } from "@/components/translate/SignsRead";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Deletable } from "@/components/ui/Deletable";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconChat, IconCheck, IconClock, IconCopy, IconSpeaker } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { Failed, InSight, LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useFocusAfter } from "@/hooks/useFocusAfter";
import { useOwnList } from "@/hooks/useOwnList";
import { getJson, type Translation } from "@/lib/api";
import { minuteText } from "@/lib/dates";
import { actingAs, withMe } from "@/lib/request";
import { hush, speak, watchVoices } from "@/lib/speech";
import { shownText } from "@/lib/translation";

type History = {
  /** Whose they are. */
  user: number;
  rows: Translation[];
  /** The oldest id fetched, deleted since or not: older ones are asked for from here. Null at the end. */
  before: number | null;
};

const PAGE = 50;
/** The most the server gives at once. */
const MAX_PAGE = 200;

const page = (user: number, rows: Translation[], limit: number): History => ({
  user,
  rows,
  before: rows.length < limit ? null : rows[rows.length - 1].id,
});

/** The newest translations, and the older ones that are `shown` already; null when signed out. */
async function fetchFirst(shown?: History): Promise<History | null> {
  const limit = Math.min(Math.max(PAGE, shown?.rows.length ?? 0), MAX_PAGE);
  const now = await withMe(getJson<Translation[]>(`/api/translations?limit=${limit}`), shown?.user);
  if (!now) return null;
  const newest = page(now.user, now.rest, limit);
  const { before } = newest;
  const older = shown && before !== null ? shown.rows.filter(({ id }) => id < before) : [];
  return older.length ? { user: now.user, rows: [...newest.rows, ...older], before: shown!.before } : newest;
}

/** Those before the given one, of the same user. */
async function fetchOlder({ user }: History, before: number): Promise<History | null> {
  const path = `/api/translations?limit=${MAX_PAGE}&before=${before}`;
  const rows = await getJson<Translation[]>(path, { headers: actingAs(user) });
  return rows && page(user, rows, MAX_PAGE);
}

export function TranslationHistory() {
  const { state, setData, retry, trouble, say, clear, remove } = useOwnList(fetchFirst);
  const history = state.status === "ready" ? state.data : null;
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState("");
  const focusAfter = useFocusAfter(state);
  const [canSpeak, setCanSpeak] = useState(false);
  const [spoke, setSpoke] = useState(false);
  const [noVoice, setNoVoice] = useState(false);

  useEffect(() => {
    // Known only in the browser, and too late to matter: the rows come from a request.
    const timer = setTimeout(() => setCanSpeak("speechSynthesis" in window));
    return () => {
      clearTimeout(timer);
      hush();
      setSpoke(false);
    };
  }, []);
  useEffect(() => (spoke ? watchVoices(setNoVoice) : undefined), [spoke]);

  async function loadMore(from: History, before: number) {
    setLoadingMore(true);
    const page = await fetchOlder(from, before).catch((e: unknown) =>
      say("Older translations could not be loaded. Try again.", e),
    );
    setLoadingMore(false);
    if (page === undefined) return;
    if (page === null) return setData(null);
    clear();
    focusAfter(page.rows.length ? `[data-row-id="${page.rows[0].id}"]` : null); // reading goes on there
    setNotice(
      page.rows.length === 0
        ? "No older translations."
        : `${page.rows.length} older ${page.rows.length === 1 ? "translation" : "translations"} loaded.`,
    );
    // The list may have been fetched afresh meanwhile; these rows would then leave a gap.
    setData((h) => (h && h.before === before ? { ...h, rows: [...h.rows, ...page.rows], before: page.before } : h));
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      say("The browser did not allow copying. Select the text instead.");
      return false;
    }
    say(null);
    setNotice(`Copied: ${text}`);
    return true;
  }

  /** Deletes after the row's confirmation, then says so and moves focus to the next row (or the page). */
  async function confirmDelete({ id, ...words }: Translation) {
    if (!(await remove(`/api/translations/${id}`, "That translation could not be deleted. Try again."))) return false;
    const rows = history?.rows ?? [];
    const at = rows.findIndex((r) => r.id === id);
    const next = rows[at + 1] ?? rows[at - 1];
    focusAfter(next ? `[data-delete-id="${next.id}"]` : null);
    setNotice(`Translation deleted: ${shownText(words)}`); // named, because the same words again would not be read out
    setData((h) => h && { ...h, rows: h.rows.filter((r) => r.id !== id) });
    return true;
  }

  function corrected(row: Translation) {
    clear();
    setNotice(row.corrected ? `Corrected: ${row.corrected}` : `Correction undone: ${row.sentence}`);
    setData((h) => h && { ...h, rows: h.rows.map((r) => (r.id === row.id ? row : r)) });
  }

  // The same functions each time, so that a list of a year is not drawn again for one row.
  const latest = useRef({ copy, corrected, confirmDelete });
  useEffect(() => {
    latest.current = { copy, corrected, confirmDelete };
  });
  const [actions] = useState<RowActions>(() => ({
    onSpeak: (text) => {
      hush();
      speak(text);
      setSpoke(true);
    },
    onCopy: (text) => latest.current.copy(text),
    onCorrected: (row) => latest.current.corrected(row),
    onDelete: (row) => latest.current.confirmDelete(row),
  }));

  return (
    <Shell
      back="/"
      backLabel="Lessons"
      title="Past translations"
      description={
        history
          ? "Only the text of a translation is kept. Deleting one removes it for good."
          : undefined
      }
      actions={
        history && history.rows.length > 0 ? (
          <ButtonLink href="/translate" icon={<IconChat size={18} />}>
            Translate
          </ButtonLink>
        ) : undefined
      }
    >
      {state.status === "error" ? (
        <ServerUnreachable message={state.message} onRetry={retry} />
      ) : state.status === "loading" ? (
        <LoadingBlock lines={4} />
      ) : !history ? (
        <SignInPrompt to="see your translations" />
      ) : (
        <>
          <p role="status" className="sr-only">
            {notice}
          </p>
          {trouble}
          {noVoice && (
            <InSight>
              <Failed text="This browser has no voice, so nothing is read aloud." />
            </InSight>
          )}
          {history.rows.length === 0 && history.before === null ? (
            <EmptyState
              icon={<IconClock size={24} />}
              title="No translations yet."
              actions={
                <ButtonLink href="/translate" variant="primary" icon={<IconChat size={18} />}>
                  Translate
                </ButtonLink>
              }
            >
              Sentences you finish on the Translate page are kept here.
            </EmptyState>
          ) : (
            <>
              <ul className="flex flex-col gap-3">
                {history.rows.map((row) => (
                  <Row key={row.id} row={row} user={history.user} canSpeak={canSpeak} {...actions} />
                ))}
              </ul>
              {history.before !== null && (
                <Button
                  className="self-center"
                  loading={loadingMore}
                  onClick={() => history.before !== null && loadMore(history, history.before)}
                >
                  Load more
                </Button>
              )}
            </>
          )}
        </>
      )}
    </Shell>
  );
}

type RowActions = {
  onSpeak: (text: string) => void;
  /** Resolves true when the text is on the clipboard. */
  onCopy: (text: string) => Promise<boolean>;
  onCorrected: (row: Translation) => void;
  /** Resolves true when the translation is gone (the row then unmounts). */
  onDelete: (row: Translation) => Promise<boolean>;
};

/** One saved translation. Delete asks once more, inline, before anything is sent. */
const Row = memo(function Row({
  row,
  user,
  canSpeak,
  onSpeak,
  onCopy,
  onCorrected,
  onDelete,
}: { row: Translation; user: number; canSpeak: boolean } & RowActions) {
  const [copied, setCopied] = useState(false);
  const text = shownText(row);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Card
      as="li"
      data-row-id={row.id}
      tabIndex={-1}
      // Laid out only near the screen. Until then it counts as this high, about what it is on a phone.
      className="flex flex-col gap-2 pb-2 [contain-intrinsic-size:auto_10rem] [content-visibility:auto] sm:pb-4"
    >
      <p className="text-lg font-medium text-foreground">{text}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <div className="min-w-0 sm:w-full">
          <SignsRead translation={row} />
        </div>
        <time dateTime={row.created_at} className="inline-flex items-center gap-1.5 text-muted">
          <IconClock size={16} />
          {minuteText(new Date(row.created_at))}
        </time>
        {/* On a phone the words alone, so that all five fit in one line on most, also while one says "Copied". Closer
            together below 375 px: some devices draw this text 5% wider than others, a whole pixel to each letter. */}
        <div className="max-[23.4rem]:-ml-1 max-[23.4rem]:w-[calc(100%+1.25rem)] max-[23.4rem]:[&>:not([role=group])>button]:min-w-11 max-[23.4rem]:[&>:not([role=group])>button]:px-1 -mr-4 -ml-1.5 max-sm:w-[calc(100%+1.375rem)] max-sm:[&>:not([role=group])]:gap-x-0 max-sm:[&>:not([role=group])>button]:px-1.5 max-sm:[&>div>button]:min-h-11 max-sm:[&>div>button>svg]:hidden [&>[role=group]]:mr-4 [&>[role=group]]:ml-1.5 max-sm:[&>[role=group]]:py-0">
          <Deletable name={`translation: ${text}`} focusId={row.id} onDelete={() => onDelete(row)}>
            <SentenceActions translation={row} user={user} onCorrected={onCorrected} />
            <Button
              size="sm"
              variant="ghost"
              icon={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
              onClick={async () => setCopied(await onCopy(text))}
              aria-label={`${copied ? "Copied" : "Copy"} translation: ${text}`}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
            {canSpeak && (
              <Button size="sm" variant="ghost" icon={<IconSpeaker size={16} />} onClick={() => onSpeak(text)}>
                Speak
              </Button>
            )}
          </Deletable>
        </div>
      </div>
    </Card>
  );
});
