"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { measureRate, MIN_FRAMES, tooSlow } from "@/lib/frameRate";
import { handsFreeStep, MAX_MISSES } from "@/lib/handsFree";
import { problem, RequestError } from "@/lib/request";
import {
  changeAfter,
  COUNTDOWN_SECONDS,
  DISCARDED,
  flaw,
  neediest,
  type NewTake,
  pack,
  randomId,
  type SavedTake,
  SIGN_PAUSE_MS,
  signName,
  someoneThere,
  TAKE_PAUSE_MS,
  takeGap,
  type TakeSign,
  targetOf,
  TOO_MANY_TAKES,
} from "@/lib/takes";
import { CLIP_SECONDS } from "@/lib/tracking/features";

export type TakePhase =
  | { name: "idle" }
  | { name: "countdown"; left: number }
  | { name: "recording" }
  | { name: "saving" }
  /** Between two takes of a hands-free run. */
  | { name: "pause"; saved: boolean; label: string; detail: string };

/** How a page keeps takes. */
export type TakeStore = {
  /** May be called again with the same take: it is kept once. */
  save: (take: NewTake) => Promise<SavedTake>;
  /** Makes sure that a take is not kept, whether or not it was ever stored. */
  discard: (take: NewTake) => Promise<void>;
  remove: (take: SavedTake) => Promise<void>;
  /** Told once a take was saved or removed, to change the counts in `signs`. */
  count: (label: string, by: 1 | -1) => void;
  /** Asks for the counts again, when they may already have what `count` would tell. Never fails. */
  recount: () => Promise<void>;
};

type MessageTone = "danger" | "warning" | "success";
/** A take that was not saved because so little of a hand or the body was seen, which may still be all there is of the sign. */
export type SetAside = { take: NewTake; why: string };

const IDLE: TakePhase = { name: "idle" };

const LEFT = "That take was cut short when you left the page. Record it again.";
const CAMERA_ENDED = "The camera stopped during that take. Record it again.";
const CAMERA_ENDED_BEFORE = "The camera stopped. Press Record once it runs again.";

/**
 * Records takes of `sign`: one for each `record()`, or with `handsFree` one after
 * another. Once this one has enough it goes on to the sign that needs takes most.
 */
export function useTakes({
  sign,
  signs,
  handsFree,
  onSelect,
  store,
  saysEnd = false,
}: {
  sign: TakeSign;
  signs: TakeSign[];
  handsFree: boolean;
  onSelect: (label: string) => void;
  store: TakeStore;
  /** The page says itself that every sign has its takes. */
  saysEnd?: boolean;
}) {
  const label = sign.label;
  const target = targetOf(sign);
  // Tagged with the sign, so a new one starts idle without an effect.
  const [tagged, setTagged] = useState<{ label: string; phase: TakePhase }>({ label, phase: IDLE });
  const phase = tagged.label === label ? tagged.phase : IDLE;
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<{ tone: MessageTone; text: string } | null>(null);
  // All of them, since several may have gone wrong before anyone gets back to the keyboard.
  const [saved, setSaved] = useState<SavedTake[]>([]);
  const [undoing, setUndoing] = useState(false);
  /** Good takes that could not be saved, or whose answer was lost. They wait here for a decision. */
  const [unsaved, setUnsaved] = useState<NewTake[]>([]);
  /** Since Record was last pressed. They are gone when it is pressed again. */
  const [aside, setAside] = useState<SetAside[]>([]);
  const [settling, setSettling] = useState<"saving" | "discarding" | null>(null);
  /** Counts the times that everything waiting or set aside was dealt with, or every take deleted: the button is gone then. */
  const [settled, setSettled] = useState(0);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const runningRef = useRef(false);
  const buffer = useRef<Float32Array[] | null>(null);
  const [tracking] = useState(measureRate);
  const misses = useRef(0);
  /** Somebody has been in view since Record was pressed. */
  const met = useRef(false);
  /** Counts what was begun or left, so that a take saved slowly can tell whether its turn is over. */
  const turn = useRef(0);
  const latest = useRef({ label, target, signs, onSelect, store, saysEnd });
  useEffect(() => {
    latest.current = { label, target, signs, onSelect, store, saysEnd };
  });

  const setPhase = useCallback((phase: TakePhase) => setTagged({ label, phase }), [label]);
  const setRun = useCallback((on: boolean) => {
    runningRef.current = on;
    setRunning(on);
  }, []);

  const keep = useCallback(async (take: NewTake) => {
    const { store } = latest.current;
    const kept = await store.save(take).catch((error) => {
      if (!(error instanceof RequestError && error.status === DISCARDED)) throw error;
      // "Discard" was pressed, no answer came, and it is wanted after all. The id stays the new one, should this fail too.
      take.take = randomId();
      return store.save(take);
    });
    setSaved((all) => [...all, kept]);
    store.count(kept.label, 1);
  }, []);

  const begin = useCallback(() => {
    const mine = (turn.current += 1);
    const stop = (text: string | null, tone: MessageTone = "danger") => {
      clearTimeout(timer.current);
      buffer.current = null;
      setRun(false);
      setPhase(IDLE);
      setMessage(text === null ? null : { tone, text });
    };

    /** Saves the take, then says what a run does next. */
    const finish = async (frames: Float32Array[], seconds: number) => {
      const missing = takeGap(label, frames);
      const about = missing && `${missing.what} ${missing.advice}`;
      const wrong = flaw(label, frames, tracking.rate()) ?? (missing?.worthSaving === false ? about : null);
      const short = frames.length < MIN_FRAMES;
      const takes = (latest.current.signs.find((s) => s.label === label)?.takes ?? 0) + 1;
      const take = { take: randomId(), label, fps: frames.length / seconds, frames: pack(frames) };
      const doubtful = wrong !== null && about !== null && !short;
      if (doubtful) setAside((all) => [...all, { take, why: about }]);
      if (!wrong) {
        setPhase({ name: "saving" });
        try {
          await keep(take);
        } catch (error) {
          // One too many was refused, and would be again.
          const refused = error instanceof RequestError && error.status === TOO_MANY_TAKES;
          if (!refused) setUnsaved((all) => [...all, take]);
          const text = `The take was not saved. ${problem(error)}`;
          if (turn.current === mine) return stop(text);
          return setMessage({ tone: "danger", text }); // another take may be under way by now
        }
      }
      if (turn.current !== mine) return; // left for another sign while saving, and perhaps come back since
      const { target } = latest.current;
      const next = () => neediest(latest.current.signs.map((s) => (s.label === label ? { ...s, takes } : s)));
      if (!runningRef.current || (short && tooSlow(tracking.rate()))) {
        if (doubtful) return stop(null); // said where it can be kept
        if (wrong || !about) stop(wrong);
        else stop(`The take was saved. ${about}`, "warning");
        // Only with the last one that it lacked: whoever comes back to it wants more.
        const other = !wrong && takes === target && next();
        if (other) latest.current.onSelect(other.label);
        return;
      }

      misses.current = wrong ? misses.current + 1 : 0;
      const there = someoneThere(label, frames);
      // Whoever has just pressed Record on a phone may still be stepping back from it.
      const early = !there && !met.current && misses.current === 1;
      met.current ||= there;
      const step = handsFreeStep({
        passed: !wrong,
        sawHand: there || early,
        misses: misses.current,
        retryMisses: true,
      });
      if (step === "stop-no-hand") return stop(wrong ?? "Stopped, because nobody was in view.");
      if (step === "stop-misses") return stop(`Stopped after ${MAX_MISSES} takes in a row that could not be saved. ${wrong}`);
      if (step === "retry" || takes < target) {
        setPhase(
          step === "retry"
            ? { name: "pause", saved: false, label: "Not saved", detail: short ? "Too few frames were tracked." : (missing?.advice ?? "Keep your hand in view.") }
            : { name: "pause", saved: true, label: `Saved ${takes} of ${target}`, detail: missing?.advice ?? changeAfter(takes) },
        );
        timer.current = setTimeout(start, TAKE_PAUSE_MS);
        return;
      }
      const other = next();
      if (other) latest.current.onSelect(other.label);
      else stop(latest.current.saysEnd ? null : `Every sign has its ${target} takes.`, "success");
    };

    const tick = (left: number) => {
      if (left > 0) {
        setPhase({ name: "countdown", left });
        timer.current = setTimeout(() => tick(left - 1), 1000);
        return;
      }
      if (document.visibilityState === "hidden") return stop(LEFT); // during the countdown
      setPhase({ name: "recording" });
      const frames: Float32Array[] = (buffer.current = []);
      const startedAt = performance.now();
      timer.current = setTimeout(() => {
        buffer.current = null;
        void finish(frames, (performance.now() - startedAt) / 1000);
      }, CLIP_SECONDS * 1000);
    };
    const start = () => tick(COUNTDOWN_SECONDS);

    setMessage(null);
    start();
  }, [keep, label, setPhase, setRun, tracking]);

  // A new sign drops the take under way; a run carries on with it.
  useEffect(() => {
    if (runningRef.current) {
      misses.current = 0;
      timer.current = setTimeout(begin, SIGN_PAUSE_MS);
    }
    return () => {
      turn.current += 1;
      clearTimeout(timer.current);
      buffer.current = null;
      setTagged({ label, phase: IDLE });
    };
  }, [begin, label]);

  /** Drops the take being recorded, if any: what there is of it would be kept as if it were the whole sign. */
  const cut = useCallback((text: string) => {
    if (!buffer.current) return;
    clearTimeout(timer.current);
    buffer.current = null;
    setRun(false);
    setPhase(IDLE);
    setMessage({ tone: "danger", text });
  }, [setPhase, setRun]);

  // The camera stops with the page.
  useEffect(() => {
    const check = () => document.visibilityState === "hidden" && cut(LEFT);
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [cut]);

  // Leaving the page only hides it, and nothing may be recorded meanwhile.
  useEffect(() => () => setRun(false), [setRun]);

  // They are only here, so the browser asks before a reload or a closed tab takes them along.
  const holding = unsaved.length > 0;
  useEffect(() => {
    if (!holding) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [holding]);

  const onFrame = useCallback((frame: Float32Array) => {
    buffer.current?.push(frame);
    tracking.frame(performance.now());
  }, [tracking]);

  function record() {
    misses.current = 0;
    met.current = false;
    setAside([]);
    setRun(handsFree);
    begin();
  }

  function stop() {
    setRun(false);
    if (phase.name === "saving") return; // recorded in full, so it is kept
    clearTimeout(timer.current);
    buffer.current = null;
    setPhase(IDLE);
  }

  /** To be called when the camera has ended. Until that is noticed its last picture goes on coming. */
  function cameraEnded() {
    if (buffer.current) return cut(CAMERA_ENDED);
    if (phase.name !== "countdown" && !running) return;
    stop(); // it may be back in the middle of the next take, which would then hold the end of the sign alone
    setMessage({ tone: "danger", text: CAMERA_ENDED_BEFORE });
  }

  async function undo() {
    const take = saved.at(-1);
    if (!take) return;
    setUndoing(true);
    let gone = false;
    try {
      await store.remove(take).catch((error) => {
        // Already gone, which is what was asked for: the answer to an earlier try was lost, or it was deleted elsewhere.
        gone = error instanceof RequestError && error.status === 404;
        if (!gone) throw error;
      });
      setSaved((all) => all.filter((t) => t !== take));
      if (gone) await store.recount();
      else store.count(take.label, -1);
      if (saved.length === 1) setSettled((n) => n + 1);
      setMessage({ tone: "success", text: `Deleted the last take of ${signName(take.label)}.` });
    } catch (error) {
      setMessage({ tone: "danger", text: `The last take could not be deleted. ${problem(error)}` });
    } finally {
      setUndoing(false);
    }
  }

  /** Does `one` for each take that waits, oldest first, up to the first that fails. */
  async function settle(doing: "saving" | "discarding", one: (take: NewTake) => Promise<void>, failed: string) {
    setSettling(doing);
    setMessage(null);
    try {
      for (const take of unsaved) {
        await one(take);
        setUnsaved((all) => all.filter((t) => t !== take));
      }
      const what = unsaved.length === 1 ? "The take was" : `${unsaved.length} takes were`;
      setMessage({ tone: "success", text: `${what} ${doing === "saving" ? "saved" : "discarded"}.` });
      setSettled((n) => n + 1);
    } catch (error) {
      setMessage({ tone: "danger", text: `${failed} ${problem(error)}` });
    } finally {
      void store.recount(); // some may have been stored, and counted, the first time
      setSettling(null);
    }
  }

  /** Saves the takes that were set aside. What the server does not confirm waits like any other take. */
  async function keepAside() {
    setSettling("saving");
    setMessage(null);
    for (const [i, { take }] of aside.entries()) {
      try {
        await keep(take);
      } catch (error) {
        const left = aside.slice(i);
        const refused = error instanceof RequestError && error.status === TOO_MANY_TAKES;
        setAside(refused ? left : []);
        if (!refused) {
          setUnsaved((all) => [...all, ...left.map(({ take }) => take)]);
          setSettled((n) => n + 1);
        }
        setMessage({ tone: "danger", text: `The take was not saved. ${problem(error)}` });
        setSettling(null);
        return;
      }
    }
    setAside([]);
    setMessage({ tone: "success", text: aside.length === 1 ? "The take was saved." : `${aside.length} takes were saved.` });
    setSettled((n) => n + 1);
    setSettling(null);
  }

  return {
    phase,
    /** A hands-free run is under way, also while it waits for the next take. */
    running,
    message,
    onFrame,
    cameraEnded,
    record,
    stop,
    undo,
    unsaved: unsaved.length,
    aside,
    keepAside,
    settling,
    settled,
    saveAgain: () => settle("saving", keep, "The take was not saved."),
    discard: () => settle("discarding", store.discard, "The take could not be discarded, and may have been saved."),
    canUndo: saved.length > 0,
    undoing,
  };
}
