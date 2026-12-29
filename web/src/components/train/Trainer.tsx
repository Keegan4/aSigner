"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { TakeRecorder } from "@/components/camera/TakeRecorder";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Field, Input, SearchInput, Textarea } from "@/components/ui/Field";
import { IconClose, IconPlus, IconTrash } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable } from "@/components/ui/States";
import { retryAll } from "@/hooks/useLoad";
import type { TakeStore } from "@/hooks/useTakes";
import { problem, RequestError } from "@/lib/request";
import {
  addSign,
  deleteTake,
  discardTake,
  listSigns,
  removeSign,
  saveAccessCode,
  savedAccessCode,
  saveTake,
  type TrainingSign,
} from "@/lib/training";
import { type TakeSign, TARGET_PER_SIGN } from "@/lib/takes";

type Access = "loading" | "open" | "needs-code" | "closed" | "outdated" | "offline";

const asTakeSign = (s: TrainingSign): TakeSign => ({
  label: s.label,
  takes: s.mine,
  everyone: s.total,
  learnt: s.can_score,
});

/**
 * Collects labelled landmark takes into the training database. Anyone with the
 * access code can record, and add signs that are not in the lessons yet.
 * Only landmark coordinates and the label are uploaded; no video leaves this tab.
 */
export function Trainer() {
  const [access, setAccess] = useState<Access>("loading");
  const [code, setCode] = useState("");
  const [signs, setSigns] = useState<TrainingSign[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [offline, setOffline] = useState("");
  const [adding, setAdding] = useState(false);

  const load = useCallback(async (tryCode: string) => {
    try {
      const rows = await listSigns(tryCode);
      setSigns(rows);
      setCode(tryCode);
      saveAccessCode(tryCode);
      setAccess("open");
      return true;
    } catch (err) {
      const status = err instanceof RequestError ? err.status : null;
      if (status === 403) setAccess("needs-code");
      else if (status === 503) setAccess("closed");
      else if (status === 404) setAccess("outdated");
      else {
        setOffline(problem(err));
        // Come back to, the page keeps what it had, and with it the takes that wait to be saved.
        setAccess((now) => (now === "open" ? now : "offline"));
      }
      return false;
    }
  }, []);

  useEffect(() => {
    // Deferred so the stored code is read in the browser, after the first render.
    const timer = setTimeout(() => void load(savedAccessCode()), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const refresh = useCallback(async () => {
    try {
      setSigns(await listSigns(code));
    } catch {
      // Counts are only a convenience; a failed refresh keeps the old ones.
    }
  }, [code]);

  const store = useMemo<TakeStore>(
    () => ({
      save: (take) => saveTake(code, take),
      discard: ({ take }) => discardTake(code, take),
      remove: (take) => deleteTake(code, take.id),
      count: (label, by) =>
        setSigns((all) =>
          all.map((s) => (s.label === label ? { ...s, total: s.total + by, mine: s.mine + by } : s)),
        ),
      recount: refresh,
    }),
    [code, refresh],
  );

  if (access === "loading") {
    return (
      <Frame>
        <LoadingBlock lines={4} />
      </Frame>
    );
  }
  if (access === "offline") {
    return (
      <Frame>
        <ServerUnreachable
          message={offline}
          onRetry={() => {
            retryAll();
            setAccess("loading");
            void load(savedAccessCode());
          }}
        />
      </Frame>
    );
  }
  if (access === "outdated") {
    return (
      <Frame>
        <Callout tone="warning" title="The server needs updating">
          The aSigner server does not have the training API. Update it, run the database migration
          and restart it.
        </Callout>
      </Frame>
    );
  }
  if (access === "closed") {
    return (
      <Frame>
        <Callout tone="info" title="Not open yet">
          Training collection is not set up on this server yet. The owner needs to set
          TRAINING_ACCESS_CODE.
        </Callout>
      </Frame>
    );
  }
  if (access === "needs-code") return <CodeForm onSubmit={load} />;

  const bySign = new Map(signs.map((s) => [s.label, s]));
  const yours = signs.reduce((a, s) => a + s.mine, 0);
  /** Signs added here can go again, as long as nobody has recorded them. */
  const removable = (label: string) => bySign.get(label)?.source === "custom" && bySign.get(label)?.total === 0;

  return (
    <Frame>
      <TakeRecorder
        signs={signs.map(asTakeSign)}
        selected={selected}
        onSelect={setSelected}
        store={store}
        countText={(sign) => `${sign.takes} of ${TARGET_PER_SIGN} from you`}
        details={(sign) => (
          <>
            {sign.everyone} from everyone · {yours} {yours === 1 ? "take" : "takes"} by you in total
          </>
        )}
        about={({ label }) => (
          <>
            {bySign.get(label)?.description && (
              <Callout tone="neutral" icon={false}>
                <span className="text-muted">How it is made: </span>
                {bySign.get(label)?.description}
              </Callout>
            )}
            {removable(label) && (
              <Button
                size="sm"
                variant="danger-ghost"
                icon={<IconTrash size={16} />}
                className="self-start"
                onClick={async () => {
                  setMessage(null);
                  try {
                    await removeSign(code, label);
                    setSelected(null);
                    await refresh();
                  } catch (err) {
                    setMessage(problem(err));
                  }
                }}
              >
                Remove {label} (no takes yet)
              </Button>
            )}
            {message && (
              <Callout tone="danger" role="alert">
                {message}
              </Callout>
            )}
          </>
        )}
        privacy={
          <>
            Only landmark coordinates and the sign&apos;s name are saved, with a random id for this browser so your own
            takes can be counted and undone. No video leaves this tab, and no name or account is attached.
          </>
        }
        chip={(sign) => ({
          extra: (sign.everyone ?? 0) > sign.takes ? ` / ${sign.everyone}` : undefined,
          dashed: bySign.get(sign.label)?.source === "custom",
          title: bySign.get(sign.label)?.description || undefined,
        })}
        filter={filter}
        listAction={
          <Button
            size="sm"
            onClick={() => setAdding((a) => !a)}
            aria-expanded={adding}
            icon={adding ? <IconClose size={16} /> : <IconPlus size={16} />}
          >
            {adding ? "Close" : "Add a sign"}
          </Button>
        }
        listTools={
          <>
            <SearchInput
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Find a sign"
              aria-label="Find a sign"
            />
            {adding && (
              <AddSignForm
                onAdd={async (label, description) => {
                  const made = await addSign(code, label, description);
                  await refresh();
                  setSelected(made.label);
                  setFilter("");
                  setAdding(false);
                }}
              />
            )}
          </>
        }
        listNote="Each button shows your takes, then everyone's. Dashed signs were added on this page."
      />
    </Frame>
  );
}

function AddSignForm({ onAdd }: { onAdd: (label: string, description: string) => Promise<void> }) {
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Card
      as="form"
      tone="sunken"
      padding="sm"
      className="flex flex-col gap-3 sm:p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onAdd(label, description);
        } catch (err) {
          setError(problem(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Name" hint="Names are saved in capitals with hyphens for spaces, so “thank you” becomes THANK-YOU.">
        <Input
          required
          maxLength={40}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="For example: thank you"
        />
      </Field>
      <Field label="How it is made" optional hint="Helps others record it the same way.">
        <Textarea maxLength={300} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}
      <Button type="submit" variant="primary" loading={busy} disabled={!label.trim()} className="self-start">
        Add sign
      </Button>
    </Card>
  );
}

function CodeForm({ onSubmit }: { onSubmit: (code: string) => Promise<boolean> }) {
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);

  return (
    <Frame>
      <Card
        as="form"
        padding="lg"
        className="flex max-w-md flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setWrong(!(await onSubmit(value.trim())));
        }}
      >
        <Field label="Access code" error={wrong ? "That code was not accepted." : undefined}>
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            autoCapitalize="none" // a phone would begin the code with a capital, and it would be wrong
            autoCorrect="off"
            spellCheck={false}
          />
        </Field>
        <Button type="submit" variant="primary" className="self-start">
          Continue
        </Button>
        <p className="text-sm text-muted">Ask the person who sent you this page for the code.</p>
      </Card>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <Shell back="/" backLabel="Lessons" title="Help train the sign model" width="default">
      {children}
    </Shell>
  );
}
