import { MIN_FRAMES, tooFewFrames } from "@/lib/frameRate";
import { handText } from "@/lib/clips";
import { hasBody, hasHand } from "@/lib/handWatch";
import { CLIP_SECONDS, FRAME_SIZE } from "@/lib/tracking/features";

/**
 * What the two take recorders (/record and /train) decide: which sign needs
 * takes most, and whether a take is worth keeping.
 */

/** Counted down before a take and before a practice attempt, so both start alike. */
export const COUNTDOWN_SECONDS = 3;
/** Takes to aim for, per sign and signer, unless a sign says otherwise. */
export const TARGET_PER_SIGN = 25;
/** The status of a take refused because there are so many of its sign (MAX_CLIPS_PER_SIGN in server/app/core/config.py). */
export const TOO_MANY_TAKES = 429;
/** The status of a take that was discarded before it arrived (server/app/services/discarded.py). */
export const DISCARDED = 410;
/** How long a hands-free run shows that a take was saved before the next countdown. */
export const TAKE_PAUSE_MS = 1500;
/** The same before a new sign, which has to be read and remembered. */
export const SIGN_PAUSE_MS = 4000;
// A sign's take is kept when a hand was tracked in at least this share of its
// frames. Low, because tracking drops out while a hand moves fast.
const MIN_HAND_SHARE = 0.25;
// Below this share it is only kept when asked to be: there is less of the sign in it than of nothing.
// Must match MOSTLY_SEEN in server/app/services/clips.py, which marks clips by it.
const MOSTLY_SEEN = 0.5;
// Below this it is saved, and said.
const WELL_SEEN = 0.75;

/** Must match IDLE_LABEL in server/app/recognition/features.py. */
export const IDLE_LABEL = "_idle";

export type TakeSign = {
  label: string;
  /** This signer's takes, which count towards the target. */
  takes: number;
  /** Everyone's takes, where others record too. */
  everyone?: number;
  /** False when the installed model has not learnt the sign; null when there is no model to ask. */
  learnt: boolean | null;
  /** Takes to aim for, where it is not TARGET_PER_SIGN. */
  target?: number;
};

export type SavedTake = { id: string | number; label: string };

/** A take as it is sent. */
export type NewTake = {
  /** Its own from the start, so that it can be sent again without being kept twice. */
  take: string;
  label: string;
  fps: number;
  frames: Float32Array<ArrayBuffer>;
};

/** 32 random hexadecimal digits. Not crypto.randomUUID, which there is none of without HTTPS. */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const signName = (label: string) => (label === IDLE_LABEL ? "No sign" : label);

/** The traced letters, and every word: only a single letter can be a held shape. */
export const moves = (label: string) => label.length > 1 || label === "J" || label === "Z";

export const targetOf = (sign: TakeSign) => sign.target ?? TARGET_PER_SIGN;
export const isDone = (sign: TakeSign) => sign.takes >= targetOf(sign);

/**
 * Signs the model has not learnt first, then those with takes to go, then the fewest takes. Of signs that somebody is
 * asked for, one already begun comes first: all takes of one sign are worth more than some of each.
 */
export function byNeed<T extends TakeSign>(signs: T[]): T[] {
  const begun = (s: T) => s.target !== undefined && s.takes > 0;
  const order = (s: T) => [s.learnt === false ? 0 : 1, isDone(s) ? 1 : 0, begun(s) ? 0 : 1, s.everyone ?? s.takes, s.takes];
  return signs
    .map((sign) => ({ sign, key: order(sign) }))
    .sort((a, b) => a.key.map((v, i) => v - b.key[i]).find((d) => d !== 0) ?? 0)
    .map(({ sign }) => sign);
}

/** The sign to record next, or null when every one has reached the target. */
export const neediest = (signs: TakeSign[]) => byNeed(signs.filter((s) => !isDone(s)))[0] ?? null;

/** How far the whole set is. Takes beyond the target do not make up for another sign's. */
export function overall(signs: TakeSign[]) {
  return {
    signs: signs.filter(isDone).length,
    takes: signs.reduce((n, s) => n + Math.min(s.takes, targetOf(s)), 0),
    target: signs.reduce((n, s) => n + targetOf(s), 0),
  };
}

/** About how many minutes the takes these signs lack will need in a hands-free run. */
export function minutesToGo(signs: TakeSign[]): number {
  const open = signs.filter((s) => !isDone(s));
  const each = COUNTDOWN_SECONDS + CLIP_SECONDS + TAKE_PAUSE_MS / 1000;
  const seconds = takesToGo(signs) * each + (open.length * SIGN_PAUSE_MS) / 1000;
  return Math.max(1, Math.round(seconds / 60));
}

export const takesToGo = (signs: TakeSign[]) => signs.reduce((n, s) => n + Math.max(0, targetOf(s) - s.takes), 0);

/** Why a take is not worth saving, or null when it is. `rate` is how many frames a second are tracked. */
export function flaw(label: string, frames: Float32Array[], rate: number | null): string | null {
  if (frames.length < MIN_FRAMES) return tooFewFrames(frames.length, rate);
  // A resting take may have no hands in view at all, so this is for signs only.
  if (label === IDLE_LABEL) return null;
  const withHand = frames.filter(hasHand).length;
  if (withHand === 0) return "No hand was in view, so that take was not saved.";
  if (withHand < frames.length * MIN_HAND_SHARE) return "A hand was hardly in view, so that take was not saved.";
  return null;
}

/** What to say about a take in which no hand, or no body, was seen for a while, and whether it is worth saving all the same. */
export type Gap = { worthSaving: boolean; what: string; advice: string };

/** Null when a hand was seen for nearly all of the take, or never. It says when, and never why. */
export function gap(label: string, frames: Float32Array[]): Gap | null {
  if (label === IDLE_LABEL) return null;
  const seen = frames.map(hasHand);
  const count = seen.filter(Boolean).length;
  if (count === 0 || count >= frames.length * WELL_SEEN) return null;
  const half = (frames.length - count) / 2;
  const [what, advice] =
    seen.indexOf(true) > half
      ? ["No hand was seen at the start.", "Have your hand in view before the countdown ends."]
      : frames.length - 1 - seen.lastIndexOf(true) > half
        ? ["No hand was seen at the end.", "Keep your hand in view until the recording ends."]
        : ["No hand was seen for part of it.", "Keep your hand where the camera can see it."];
  return { worthSaving: count >= frames.length * MOSTLY_SEEN, what, advice };
}

/**
 * The same for a take to record, where a word also needs the shoulders: nothing else says where the hands are. In all
 * of the 565 recorded clips they were seen for nearly the whole time, and a model that was shown a word only without
 * them did not learn it (HANDOFF.md, "Takes and recorded clips"). Letters it learns all the same.
 */
export function takeGap(label: string, frames: Float32Array[]): Gap | null {
  const hand = gap(label, frames);
  const isWord = label !== IDLE_LABEL && label.length > 1;
  if (hand?.worthSaving === false || !isWord || frames.filter(hasBody).length >= frames.length * MOSTLY_SEEN) return hand;
  return { worthSaving: false, what: "Your shoulders were not seen.", advice: "Move back until your shoulders are in the picture." };
}

/** What the camera did not see of an attempt that was missed, with what may help. Nothing when it saw it all. */
export function unseenIn(gloss: string, frames: Float32Array[]): string[] {
  const said: string[] = [];
  if (!frames.every(hasHand)) said.push([handText(frames), gap(gloss, frames)?.advice].filter(Boolean).join(" "));
  // Measured (HANDOFF.md, T2): without a body hardly any word is read right, and a quarter of the letters are not.
  if (frames.length > 0 && !frames.some(hasBody))
    said.push("Your shoulders were not seen, and signs are often misread without them. Move back until they are in the picture.");
  return said;
}

/** Whether anybody was in front of the camera, which is all a "No sign" take can be asked for. */
export const someoneThere = (label: string, frames: Float32Array[]) =>
  frames.some(label === IDLE_LABEL ? (frame) => frame.some((v) => v !== 0) : hasHand);

/** The frames back to back, as the server takes them. */
export function pack(frames: Float32Array[]): Float32Array<ArrayBuffer> {
  const body = new Float32Array(frames.length * FRAME_SIZE);
  frames.forEach((frame, i) => body.set(frame, i * FRAME_SIZE));
  return body;
}

// The model has to recognise signs from any of these, as the README asks. One at
// a time, so that somebody standing back from the screen can take it in.
const CHANGES = [
  "Change your distance from the camera a little.",
  "Move a little to one side, or higher or lower.",
  "Change your hand angle a little.",
];
export const changeAfter = (takes: number) => CHANGES[takes % CHANGES.length];
