"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { TakeRecorder } from "@/components/camera/TakeRecorder";
import { Button, ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Deletable } from "@/components/ui/Deletable";
import { Field, Input, SearchInput, Textarea } from "@/components/ui/Field";
import { IconClose, IconPlus, IconTrash } from "@/components/ui/Icons";
import { Shell } from "@/components/ui/Shell";
import { Announced, LoadingBlock, ServerUnreachable } from "@/components/ui/States";
import { retryAll } from "@/hooks/useLoad";
import type { TakeStore } from "@/hooks/useTakes";
import { useTrackingAhead } from "@/hooks/useTrackingAhead";
import { bringIntoView } from "@/lib/bringIntoView";
import { visibleMain } from "@/lib/focusMain";
import { problem, RequestError } from "@/lib/request";
import {
  addSign,
  type Asked,
  askedFor,
  deleteAllTakes,
  deleteTake,
  discardTake,
  listSigns,
  NOT_SET_UP,
  pickAsked,
  removeSign,
  saveAccessCode,
  savedAccessCode,
  saveTake,
  type TrainingSign,
} from "@/lib/training";
import { minutesToGo, overall, type TakeSign, targetOf } from "@/lib/takes";

type Access = "loading" | "open" | "needs-code" | "closed" | "outdated" | "offline";

const asTakeSign = (s: TrainingSign): TakeSign => ({
  label: s.label,
  takes: s.mine,
  everyone: s.total,
  learnt: s.can_score,
});

/** Said before anybody gives the code, and again where the takes are made. */
const PRIVACY =
  "Your video stays in this browser. What is saved is the points tracked on your hands, body and face, the sign's name " +
  "and the time, with a random number for this browser so that you can count and delete your takes. Your name is not saved.";

const minutes = (n: number) => `about ${n} ${n === 1 ? "minute" : "minutes"}`;
const askedText = (signs: number, takes: number) =>
  `You are asked for ${takes} ${takes === 1 ? "take" : "takes"} of ${signs === 1 ? "one sign" : `each of ${signs} signs`}`;

/**
 * Collects labelled landmark takes into the training database. Anyone with the
 * access code can record, and add signs that are not in the lessons yet.
 * Only landmark coordinates and the label are uploaded; no video leaves this tab.
 *
 * A link may ask for certain signs (`askedFor`). Then only those are shown, and the page says when they are done.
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
  const [asked, setAsked] = useState<Asked | null>(null);
  /** Counts the times that every take was deleted: the recorder starts afresh, so that it offers none of them any more. */
  const [cleared, setCleared] = useState(0);
  const [deletion, setDeletion] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  /** The code no longer opens the page that is open. What it holds stays, and the new one is asked for on it. */
  const [refused, setRefused] = useState(false);
  /** Resolves with what went wrong, or null. */
  const load = useCallback(async (tryCode: string) => {
    try {
      const rows = await listSigns(tryCode);
      setSigns(rows);
      setCode(tryCode);
      saveAccessCode(tryCode);
      setAccess("open");
      setRefused(false);
      return null;
    } catch (err) {
      const status = err instanceof RequestError ? err.status : null;
      setOffline(problem(err));
      if (status === 403) setRefused(true);
      // Come back to, the page keeps what it had, and with it the takes that wait to be saved.
      setAccess((now) => {
        if (now === "open") return now;
        if (status === 403) return "needs-code";
        if (status === 503 && problem(err) === NOT_SET_UP) return "closed";
        return status === 404 ? "outdated" : "offline";
      });
      return status === 403 ? "That code was not accepted." : problem(err);
    }
  }, []);

  useEffect(() => {
    // Deferred so the stored code and the address are read in the browser, after the first render.
    const timer = setTimeout(() => {
      setAsked(askedFor(window.location.search));
      void load(savedAccessCode());
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  // The text and the button that were there have gone, and the page starts at its top again.
  const askedForCode = useRef(false);
  useEffect(() => {
    if (access === "open" && askedForCode.current) {
      window.scrollTo(0, 0);
      visibleMain()?.focus({ preventScroll: true });
    }
    askedForCode.current = access === "needs-code";
  }, [access]);

  /** Passes on what was asked for, and notices when the code was not accepted. */
  const noting = useCallback(<T,>(asked: Promise<T>) => {
    asked.catch((err) => {
      if (err instanceof RequestError && err.status === 403) setRefused(true);
    });
    return asked;
  }, []);

  const refresh = useCallback(async () => {
    try {
      setSigns(await listSigns(code));
    } catch {
      // Counts are only a convenience; a failed refresh keeps the old ones.
    }
  }, [code]);

  /** Takes on their way to the server, and how many there have been. */
  const sending = useRef(new Set<Promise<unknown>>());
  const sent = useRef(0);
  /** The ids of those that nobody knows the end of: they may be stored, or yet arrive. */
  const unsure = useRef(new Set<string>());
  const store = useMemo<TakeStore>(
    () => ({
      save: (take) => {
        const saving = noting(saveTake(code, take));
        sent.current += 1;
        sending.current.add(saving);
        const id = take.take; // it may get another
        unsure.current.add(id);
        saving.then(() => unsure.current.delete(id), () => {});
        const over = () => void sending.current.delete(saving);
        saving.then(over, over);
        return saving;
      },
      discard: ({ take }) => noting(discardTake(code, take)),
      remove: (take) => noting(deleteTake(code, take.id)),
      count: (label, by) => {
        setDeletion(null); // no longer true with a new take
        setSigns((all) => all.map((s) => (s.label === label ? { ...s, total: s.total + by, mine: s.mine + by } : s)));
      },
      recount: refresh,
    }),
    [code, noting, refresh],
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
          The aSigner server does not have the training API. Update it, run the database migration and restart it.
        </Callout>
      </Frame>
    );
  }
  if (access === "closed") {
    return (
      <Frame>
        <Callout tone="info" title="Not open yet">
          Training collection is not set up on this server yet. The owner needs to set TRAINING_ACCESS_CODE.
        </Callout>
      </Frame>
    );
  }
  if (access === "needs-code") {
    return (
      <Frame>
        <CodeForm asked={asked} onSubmit={load} />
      </Frame>
    );
  }

  const bySign = new Map(signs.map((s) => [s.label, s]));
  const yours = signs.reduce((a, s) => a + s.mine, 0);
  /** Signs added here can go again, as long as nobody has recorded them. */
  const removable = (label: string) => bySign.get(label)?.source === "custom" && bySign.get(label)?.total === 0;
  const { found, unknown } = asked ? pickAsked(asked, signs) : { found: [], unknown: [] };
  // They are wanted whether or not the model knows them, so that is not said.
  const wanted = asked && found.map((s) => ({ ...asTakeSign(s), learnt: null, target: asked.takes }));
  const all = wanted?.length ? overall(wanted) : null;
  const left = all && all.target - all.takes;

  async function deleteAll() {
    setDeletion(null);
    try {
      // One on its way would come after the deletion, and be kept. A run may even begin others meanwhile.
      let before: number;
      do {
        before = sent.current;
        await Promise.allSettled(sending.current);
        // One that was given up may arrive after the deletion too, unless the server is told of it.
        for (const take of [...unsure.current]) {
          await noting(discardTake(code, take));
          unsure.current.delete(take);
        }
        await noting(deleteAllTakes(code));
      } while (sent.current !== before);
      setSigns((all) => all.map((s) => ({ ...s, total: s.total - s.mine, mine: 0 })));
      setCleared((n) => n + 1);
      setDeletion({ tone: "success", text: "All your takes were deleted." });
      visibleMain()?.focus({ preventScroll: true }); // the button is about to go
      return true;
    } catch (err) {
      setDeletion({ tone: "danger", text: `Your takes could not be deleted. ${problem(err)}` });
      return false;
    }
  }

  return (
    <Frame
      description={
        asked && all && wanted
          ? `${askedText(wanted.length, asked.takes)}. ` +
            (left ? `${left} to go, ${minutes(minutesToGo(wanted))}.` : "You have done them all.")
          : undefined
      }
    >
      {unknown.length > 0 && (
        <Callout tone="warning">
          The link also asks for {unknown.join(", ")}, which {unknown.length === 1 ? "is" : "are"} not in the list here.
          Please tell the person who sent it.
        </Callout>
      )}
      {refused && <NewCode onSubmit={load} />}
      <TakeRecorder
        key={cleared}
        signs={wanted?.length ? wanted : signs.map(asTakeSign)}
        selected={selected}
        onSelect={setSelected}
        store={store}
        asked={all !== null}
        countText={(sign) => `${sign.takes} of ${targetOf(sign)} from you`}
        details={(sign) =>
          !all && (
            <>
              {sign.everyone} from everyone · {yours} {yours === 1 ? "take" : "takes"} by you in total
            </>
          )
        }
        about={({ label }) => (
          <>
            {bySign.get(label)?.sign_bank_url && (
              <TextLink
                href={bySign.get(label)!.sign_bank_url!}
                external
                className="relative self-start text-sm after:absolute after:-inset-x-2 after:-inset-y-3"
              >
                See it in the SgSL Sign Bank
              </TextLink>
            )}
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
                    await noting(removeSign(code, label));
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
        privacy={PRIVACY}
        cameraHelp="No picture? Allow the camera when the browser asks. If a chat app opened this page, open the link in Safari or Chrome instead."
        ending={
          all && (
            <Callout tone="success" title="That is all. Thank you!">
              All {all.target} takes are saved. You can close this page.
            </Callout>
          )
        }
        chip={(sign) => ({
          extra: !all && (sign.everyone ?? 0) > sign.takes ? ` / ${sign.everyone}` : undefined,
          dashed: bySign.get(sign.label)?.source === "custom",
          title: bySign.get(sign.label)?.description || undefined,
        })}
        filter={filter}
        listAction={
          all ? (
            // A page load, which asks first if takes are waiting to be saved.
            <ButtonLink native href="/train" size="sm">
              All signs
            </ButtonLink>
          ) : (
            <Button
              size="sm"
              onClick={() => setAdding((a) => !a)}
              aria-expanded={adding}
              icon={adding ? <IconClose size={16} /> : <IconPlus size={16} />}
            >
              {adding ? "Close" : "Add a sign"}
            </Button>
          )
        }
        listTools={
          !all && (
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
                    const made = await noting(addSign(code, label, description));
                    await refresh();
                    setSelected(made.label);
                    setFilter("");
                    setAdding(false);
                  }}
                />
              )}
            </>
          )
        }
        listNote={
          all
            ? "Each button shows your takes."
            : "Each button shows your takes, then everyone's. Dashed signs were added on this page."
        }
      />
      <div className="flex flex-col gap-4">
        {yours > 0 && (
          <Deletable
            name="all my takes"
            text="Delete all my takes"
            question={yours === 1 ? "Delete your take for good?" : `Delete all ${yours} for good?`}
            onDelete={deleteAll}
          />
        )}
        {deletion?.tone === "danger" && (
          <Callout tone="danger" role="alert">
            {deletion.text}
          </Callout>
        )}
        <Announced>{deletion?.tone === "success" && <Callout tone="success">{deletion.text}</Callout>}</Announced>
      </div>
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

/** The first thing somebody sees who was sent a link: what this is, what is kept, and only then the code. */
function CodeForm({ asked, onSubmit }: { asked: Asked | null; onSubmit: (code: string) => Promise<string | null> }) {
  return (
    <>
      <div className="flex max-w-2xl flex-col gap-4 leading-relaxed">
        <p>
          You make signs to your camera, and a sign model learns from them to read Singapore Sign Language. The page
          shows which sign to make. Press Record, wait for 3, 2, 1, and make the sign. Each recording is one second and
          is called a take. {asked ? "“Keep going” is switched on:" : "With “Keep going” switched on,"} the next one
          starts by itself, so you need not touch the phone: stand it up, so that both hands are free, and step back
          until your head, shoulders and hands are in the picture.
        </p>
        {asked && (
          <p className="font-medium">
            {askedText(asked.signs.length, asked.takes)}:{" "}
            {minutes(minutesToGo(asked.signs.map((label) => ({ label, takes: 0, learnt: null, target: asked.takes }))))}
            . {asked.signs.length === 1 ? "It is" : "They are"} {asked.signs.join(", ").replace("NO-SIGN", "No sign")}.
          </p>
        )}
        <p>
          You can stop at any time and go on another day, with the same link, phone and browser. There you can also
          delete all your takes. A model that has learnt from them before stays as it is.
        </p>
        <p>{PRIVACY}</p>
        <p>If a chat app opened this page, open the link in Safari or Chrome instead. The camera works best there.</p>
      </div>
      <CodeCard onSubmit={onSubmit}>
        <p className="text-sm text-muted">
          If you agree to this, type the code. The person who sent you this page has it.
        </p>
      </CodeCard>
    </>
  );
}

/** Asks for the code on the page itself, which may hold takes that wait to be saved. */
function NewCode({ onSubmit }: { onSubmit: (code: string) => Promise<string | null> }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => bringIntoView(box.current), []); // it comes up above the camera, and whoever pressed something is below
  return (
    <div ref={box} className="flex scroll-my-4 flex-col gap-4">
      <Callout tone="warning" role="alert" title="The access code has changed">
        Type the new one to go on. The person who sent you this page has it. Takes that wait to be saved stay here
        meanwhile, as long as you do not reload the page.
      </Callout>
      <CodeCard
        onSubmit={async (code) => {
          const wrong = await onSubmit(code);
          if (!wrong) visibleMain()?.focus({ preventScroll: true }); // the form is gone
          return wrong;
        }}
      />
    </div>
  );
}

function CodeCard({ onSubmit, children }: { onSubmit: (code: string) => Promise<string | null>; children?: ReactNode }) {
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); // the server takes a second over a wrong code
  useTrackingAhead(value !== ""); // whoever types a code has read the page and is about to record
  return (
    <Card
      as="form"
      padding="lg"
      className="flex max-w-md flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setWrong(await onSubmit(value.trim()));
        setBusy(false);
      }}
    >
      <Field label="Access code" error={wrong ?? undefined}>
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="none" // a phone would begin the code with a capital, and it would be wrong
          autoCorrect="off"
          spellCheck={false}
        />
      </Field>
      <Button type="submit" variant="primary" loading={busy} className="self-start">
        Continue
      </Button>
      {children}
    </Card>
  );
}

function Frame({ description, children }: { description?: string; children: ReactNode }) {
  return (
    <Shell back="/" backLabel="Lessons" title="Help train the sign model" description={description} width="default">
      {children}
    </Shell>
  );
}
