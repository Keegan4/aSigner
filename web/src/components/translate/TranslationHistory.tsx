"use client";

import { useEffect, useRef, useState } from "react";

import { Button, ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Deletable } from "@/components/ui/Deletable";
import { EmptyState } from "@/components/ui/EmptyState";
import { GlossTokens } from "@/components/ui/Gloss";
import { IconChat, IconCheck, IconClock, IconCopy, IconSpeaker } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { InSight, LoadingBlock, ServerUnreachable, SignInPrompt, SomebodyElse } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Translation } from "@/lib/api";
import { visibleMain } from "@/lib/focusMain";
import { actingAs, request, RequestError, withMe } from "@/lib/request";
import { hush, speak } from "@/lib/speech";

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

const page = (user: number, rows: Translation[], limit = PAGE): History => ({
  user,
  rows,
  before: rows.length < limit ? null : rows[rows.length - 1].id,
});

/** The newest translations, as many as are `shown` already; null when signed out. */
async function fetchFirst(shown?: History): Promise<History | null> {
  const limit = Math.min(Math.max(PAGE, shown?.rows.length ?? 0), MAX_PAGE);
  const now = await withMe(getJson<Translation[]>(`/api/translations?limit=${limit}`), shown?.user);
  return now && page(now.user, now.rest, limit);
}

/** Those before the given one, of the same user. */
async function fetchOlder({ user }: History, before: number): Promise<History | null> {
  const path = `/api/translations?limit=${PAGE}&before=${before}`;
  const rows = await getJson<Translation[]>(path, { headers: actingAs(user) });
  return rows && page(user, rows);
}

const MAIN = "main#main";

export function TranslationHistory() {
  const [failed, setFailed] = useState<string | null>(null);
  /** The user whose list this was when the server said that somebody else is signed in. */
  const [replaced, setReplaced] = useState<number | null>(null);
  const { state, setData, retry } = useLoad<History | null>(async (shown) => {
    const now = await fetchFirst(shown ?? undefined);
    // Said of the list before, which may have been somebody else's.
    setFailed(null);
    setReplaced(null);
    return now;
  }, { stay: true }); // with the older ones that were loaded
  const history = state.status === "ready" ? state.data : null;
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState("");
  const focusAfter = useRef<string | null>(null);
  const [canSpeak, setCanSpeak] = useState(false);

  useEffect(() => {
    // Known only in the browser, and too late to matter: the rows come from a request.
    const timer = setTimeout(() => setCanSpeak("speechSynthesis" in window));
    return () => {
      clearTimeout(timer);
      hush();
    };
  }, []);

  async function loadMore(from: History, before: number) {
    setLoadingMore(true);
    const page = await fetchOlder(from, before).catch((e: unknown) => {
      if (e instanceof RequestError && e.status === 409) setReplaced(from.user);
      else setFailed("Older translations could not be loaded. Try again.");
    });
    setLoadingMore(false);
    if (page === undefined) return;
    if (page === null) return setData(null);
    setFailed(null);
    setReplaced(null);
    // Reading goes on from the first new row, or stays put when there was nothing older.
    focusAfter.current = page.rows.length ? `[data-row-id="${page.rows[0].id}"]` : MAIN;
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
      setFailed("The browser did not allow copying. Select the text instead.");
      return false;
    }
    setFailed(null);
    setNotice(`Copied: ${text}`);
    return true;
  }

  async function remove(id: number) {
    if (!history) return false;
    const headers = actingAs(history.user);
    const res = await request(`/api/translations/${id}`, { method: "DELETE", headers }).catch(() => null);
    if (res?.status === 409) {
      setReplaced(history.user);
      return false;
    }
    // 404 means it is already gone, which is what was asked for.
    if (!res || (!res.ok && res.status !== 404)) {
      setFailed("That translation could not be deleted. Try again.");
      return false;
    }
    setFailed(null);
    setReplaced(null);
    setData((h) => h && { ...h, rows: h.rows.filter((r) => r.id !== id) });
    return true;
  }

  /** Deletes after the row's confirmation, then says so and moves focus to the next row (or the page). */
  async function confirmDelete(id: number) {
    const rows = history?.rows ?? [];
    const at = rows.findIndex((r) => r.id === id);
    const next = rows[at + 1] ?? rows[at - 1];
    const sentence = rows[at]?.sentence;
    const done = await remove(id);
    if (done) {
      focusAfter.current = next ? `[data-delete-id="${next.id}"]` : MAIN;
      setNotice(`Translation deleted: ${sentence}`); // named, because the same words again would not be read out
    }
    return done;
  }

  // Once the list has rendered again, focus goes where confirmDelete or loadMore chose.
  useEffect(() => {
    const target = focusAfter.current;
    if (target === null) return;
    focusAfter.current = null;
    const main = visibleMain();
    (target === MAIN ? main : main?.querySelector<HTMLElement>(target))?.focus();
  }, [state]);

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
          {replaced === history.user ? (
            <InSight>
              <SomebodyElse />
            </InSight>
          ) : failed && (
            <InSight>
              <Callout tone="danger" role="alert">
                {failed}
              </Callout>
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
                  <Row key={row.id} row={row} canSpeak={canSpeak} onCopy={copy} onDelete={confirmDelete} />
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

/** One saved translation. Delete asks once more, inline, before anything is sent. */
function Row({
  row,
  canSpeak,
  onCopy,
  onDelete,
}: {
  row: Translation;
  canSpeak: boolean;
  /** Resolves true when the text is on the clipboard. */
  onCopy: (text: string) => Promise<boolean>;
  /** Resolves true when the translation is gone (the row then unmounts). */
  onDelete: (id: number) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <Card as="li" data-row-id={row.id} tabIndex={-1} className="flex flex-col gap-3">
      <p className="text-lg font-medium text-foreground">{row.sentence}</p>
      <GlossTokens glosses={row.glosses} size="sm" />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
        <time dateTime={row.created_at} className="inline-flex items-center gap-1.5 text-muted">
          <IconClock size={16} />
          {new Date(row.created_at).toLocaleString()}
        </time>
        <Deletable name={`translation: ${row.sentence}`} focusId={row.id} onDelete={() => onDelete(row.id)}>
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            onClick={async () => setCopied(await onCopy(row.sentence))}
            aria-label={`${copied ? "Copied" : "Copy"} translation: ${row.sentence}`}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          {canSpeak && (
            <Button size="sm" variant="ghost" icon={<IconSpeaker size={16} />} onClick={() => {
              hush();
              speak(row.sentence);
            }}>
              Speak
            </Button>
          )}
        </Deletable>
      </div>
    </Card>
  );
}
