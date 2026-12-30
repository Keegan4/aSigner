"use client";

import { memo, useEffect, useRef, useState } from "react";

import { Button, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, FileInput, Select } from "@/components/ui/Field";
import { GlossTokens } from "@/components/ui/Gloss";
import { IconClose, IconDownload, IconFilm } from "@/components/ui/Icons";
import { Meter } from "@/components/ui/Meter";
import { ModelNote } from "@/components/ui/ModelNote";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Shell } from "@/components/ui/Shell";
import { SignInPrompt, SomebodyElse } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { useScreenOn } from "@/hooks/useScreenOn";
import { usePageUser, useSession } from "@/hooks/useSession";
import { type ModelInfo, WS_URL } from "@/lib/api";
import { otherUserSeen } from "@/lib/otherUser";
import { forUser, OTHER_USER, TOO_MANY, TOO_MANY_TEXT } from "@/lib/reconnect";
import { FRAME_SIZE, packFrame } from "@/lib/tracking/features";
import type { Trackers } from "@/lib/tracking/landmarkers";
import { inCameraShape } from "@/lib/videoShape";

/** Messages of the server's /ws/translate-video endpoint (server/app/ws/translate.py). */
type Message =
  | { type: "ready"; model: ModelInfo | null }
  | { type: "window"; t: number; label: string | null; top: [string, number][] }
  | { type: "gloss"; t: number; gloss: string; glosses: string[] }
  | { type: "sentence"; t: number; glosses: string[]; sentence: string; from_model: boolean; id?: number }
  | { type: "done" }
  | { type: "error"; code: string; message: string };

type Window = Extract<Message, { type: "window" }>;
type Gloss = Extract<Message, { type: "gloss" }>;
type Sentence = Extract<Message, { type: "sentence" }>;

type Status =
  | { kind: "empty" }
  | { kind: "loaded" }
  /** `progress` is null until the tracker is there. */
  | { kind: "running"; progress: number | null }
  /** `hand` is whether one was seen at all. */
  | { kind: "done"; hand: boolean }
  | { kind: "stopped" }
  | { kind: "error"; message: string }
  | { kind: "signed-out" }
  | { kind: "other-user" };

// The video is drawn at most this wide for tracking; larger frames only slow MediaPipe down.
const MAX_WIDTH = 640;
const RATES = [10, 15, 30];

const time = (t: number) => `${t.toFixed(2)}s`;
const percent = (p: number) => `${Math.round(p * 100)}%`;

const SEEK_MS = 15_000;
/** Later than any video ends. */
const PAST_THE_END = 1e7;

/** Its message is a sentence to show. Whatever else goes wrong has words for programmers. */
class Trouble extends Error {}

/** Waits for the video to show the frame at `t` seconds. */
function seek(video: HTMLVideoElement, t: number) {
  return new Promise<void>((resolve, reject) => {
    const clear = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", fail);
    };
    const done = () => {
      clear();
      resolve();
    };
    const fail = () => {
      clear();
      reject(new Trouble(`The video could not be read any further than ${time(t)}.`));
    };
    const timer = setTimeout(fail, SEEK_MS);
    video.addEventListener("seeked", done);
    video.addEventListener("error", fail);
    video.currentTime = t;
  });
}

const UNPLAYABLE =
  "This browser cannot play that video. One from a phone may play in another browser, or once it is saved as MP4 (H.264).";
const NO_PICTURE = "There is no picture in that file.";
const LOST = "The connection to the aSigner server was lost.";
const NO_TRACKER =
  "The hand tracker could not be started. Check your connection, and that graphics acceleration (WebGL) is on in this browser.";
const TRACKER_BROKE = "The hand tracker has stopped working. Try again.";
const CONNECT_MS = 15_000;
/** The server is silent for as long as it writes one sentence, 15 s at most. */
const SILENCE_MS = 30_000;

const failure = (message: string): Status =>
  message === "signed-out" || message === "other-user" ? { kind: message } : { kind: "error", message };

/**
 * Translates a recorded video instead of a live camera: a debugging aid for
 * the sign model. The video is stepped through frame by frame in the browser
 * and only landmark coordinates, each with its time in the video, are sent.
 */
export function VideoTranslator() {
  const user = usePageUser();
  // Said before a video is chosen, which signing in would lose. Not when it could not be found out: connecting may still tell.
  const signedOut = !useSession().failed && user === null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackers = useRef<Trackers | null>(null);
  const closeTrackers = useRef<((trackers: Trackers) => void) | null>(null);
  const socket = useRef<WebSocket | null>(null);
  /** Counts runs begun and ended. A run whose number has passed is over, whatever has begun since. */
  const run = useRef(0);
  const hand = useRef(false);
  /** Every frame has been sent, and the rest is up to the server. */
  const ended = useRef(false);
  /** Why no more frames could be sent, to be said once the server has answered for those that were. */
  const broke = useRef<Status | null>(null);
  const patience = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Gives the connection up unless the server says something within this time. */
  const waitFor = useRef<(ms: number) => void>(() => {});
  // MediaPipe's video mode needs timestamps that always increase, across runs too.
  const lastMs = useRef(0);

  const [url, setUrl] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "empty" });
  const [rate, setRate] = useState(15);
  const [mirror, setMirror] = useState(false);
  const [save, setSave] = useState(false);
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [windows, setWindows] = useState<Window[]>([]);
  const [glosses, setGlosses] = useState<Gloss[]>([]);
  const [sentences, setSentences] = useState<Sentence[]>([]);

  useEffect(() => {
    return () => {
      // Leaving the page only hides it, so it must be fit to be shown again.
      stop();
      if (trackers.current) closeTrackers.current?.(trackers.current);
      trackers.current = null;
    };
  }, []);

  useScreenOn(status.kind === "running"); // a phone that locks its screen would stop it

  function choose(file: File | undefined) {
    if (!file) return;
    stop();
    if (url) URL.revokeObjectURL(url); // not on leaving the page: it still shows the video on coming back
    setUrl(URL.createObjectURL(file));
    setName(file.name);
    setStatus({ kind: "loaded" });
    setWindows([]);
    setGlosses([]);
    setSentences([]);
  }

  /** Not for one that breaks off halfway, which `seek` notices. */
  function refuse(message: string) {
    if (status.kind !== "loaded") return;
    if (url) URL.revokeObjectURL(url);
    setUrl(null);
    setName("");
    setStatus({ kind: "error", message });
  }

  /** Draws the current video frame (mirrored if asked) onto the canvas and returns its context. */
  function paint(mirrored = mirror) {
    const video = videoRef.current!;
    const canvas = canvasRef.current!;
    const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.save();
    if (mirrored) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    ctx.restore();
    return ctx;
  }

  async function show(t: number) {
    const video = videoRef.current;
    if (!video || status.kind === "running") return;
    try {
      await seek(video, t);
      paint();
    } catch {
      // The frame before stays, and translating again says what is wrong.
    }
  }

  function connect() {
    return new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(`${WS_URL}/ws/translate-video${save ? "?save=true" : ""}`, forUser(user ?? null));
      ws.binaryType = "arraybuffer";
      socket.current = ws;
      let ready = false;
      const fail = (message: string) => {
        clearTimeout(patience.current);
        reject(new Trouble(message));
        // Once connected nobody waits for the promise any more. A run that was stopped, or has failed, says no more.
        if (!ready || socket.current !== ws) return;
        socket.current = null;
        run.current++;
        const why = failure(message);
        setStatus(why.kind === "error" && broke.current ? broke.current : why);
      };
      waitFor.current = (ms) => {
        clearTimeout(patience.current);
        patience.current = setTimeout(() => {
          fail(ready ? LOST : "The aSigner server is taking too long to answer.");
          ws.close();
        }, ms);
      };
      waitFor.current(CONNECT_MS);
      ws.onmessage = (e) => {
        const message: Message = JSON.parse(e.data);
        if (ended.current && !broke.current) waitFor.current(SILENCE_MS);
        switch (message.type) {
          case "ready":
            ready = true;
            clearTimeout(patience.current);
            setModel(message.model);
            resolve(ws);
            break;
          case "window":
            setWindows((list) => [...list, message]);
            break;
          case "gloss":
            setGlosses((list) => [...list, message]);
            break;
          case "sentence":
            setSentences((list) => [...list, message]);
            break;
          case "done":
            socket.current = null;
            setStatus(broke.current ?? { kind: "done", hand: hand.current });
            ws.close();
            break;
          case "error":
            fail(message.message);
            break;
        }
      };
      ws.onclose = (e) => {
        clearTimeout(patience.current);
        if (e.code === 4401) fail("signed-out"); // also halfway, after signing out in another tab
        else if (e.code === OTHER_USER) {
          otherUserSeen();
          reject(new Trouble("other-user"));
        }
        else if (e.code === TOO_MANY) reject(new Trouble(TOO_MANY_TEXT));
        else fail(ready ? LOST : "The aSigner server cannot be reached right now.");
      };
    });
  }

  async function translate() {
    const video = videoRef.current;
    if (!video || !url) return;
    const mine = ++run.current;
    ended.current = false;
    broke.current = null;
    hand.current = false;
    setWindows([]);
    setGlosses([]);
    setSentences([]);
    setStatus({ kind: "running", progress: null });
    /** Has the server read what it still has, and finish the sentence. */
    const end = (ws: WebSocket) => {
      ended.current = true;
      ws.send(JSON.stringify({ type: "end" }));
      waitFor.current(SILENCE_MS);
    };
    let sent = false;
    // iOS loads no video until something plays it, which must follow a tap straight away.
    const loaded = video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? null : video.play();
    try {
      if (loaded) {
        await loaded.catch(() => {
          throw new Trouble(UNPLAYABLE);
        });
        video.pause();
      }
      // Fetched here, not with the page: most visits to the site never track anything.
      const [{ DrawingUtils, HandLandmarker }, tracking] = await Promise.all([
        import("@mediapipe/tasks-vision"),
        import("@/lib/tracking/landmarkers"),
      ]).catch(() => {
        throw new Trouble(NO_TRACKER);
      });
      if (run.current !== mine) return; // before a connection is made that nobody would close
      const { detect } = tracking;
      closeTrackers.current = tracking.closeTrackers;
      const [ws, tracker] = await Promise.all([
        connect(),
        trackers.current ??
          tracking.loadTrackers().then(
            (loaded) => {
              // Here, as nobody waits below any more when connecting has failed meanwhile.
              if (run.current === mine) trackers.current = loaded;
              else tracking.closeTrackers(loaded);
              return loaded;
            },
            (error) => {
              console.warn(error); // MediaPipe's own words are a page of C++
              throw new Trouble(NO_TRACKER);
            },
          ),
      ]);
      if (run.current !== mine) return;
      const draw = new DrawingUtils(canvasRef.current!.getContext("2d")!);
      // One recorded in a browser does not say how long it is until its end has been looked for.
      if (!Number.isFinite(video.duration)) await seek(video, PAST_THE_END).catch(() => {});
      const base = lastMs.current + 1000;
      let progress: number | null = null;

      for (let t = 0; t <= video.duration; t += 1 / rate) {
        if (run.current !== mine) return;
        await seek(video, t);
        if (video.currentTime < t - 1 / rate) break; // it ends before it says
        const ctx = paint();
        const timeMs = base + t * 1000;
        lastMs.current = timeMs;
        const result = detect(tracker, ctx.canvas, timeMs);
        hand.current ||= Boolean(result.leftHand || result.rightHand);
        for (const points of result.hands) {
          draw.drawConnectors(points, HandLandmarker.HAND_CONNECTIONS, { color: "#f59e0b", lineWidth: 2 });
          draw.drawLandmarks(points, { color: "#fef3c7", radius: 2 });
        }
        const message = new ArrayBuffer(FRAME_SIZE * 4 + 8);
        new Float32Array(message, 0, FRAME_SIZE).set(
          inCameraShape(packFrame(result), video.videoWidth, video.videoHeight),
        );
        new DataView(message).setFloat64(FRAME_SIZE * 4, t, true);
        if (ws.readyState !== WebSocket.OPEN) throw new Trouble(LOST);
        ws.send(message);
        sent = true;
        // The page renders when the percentage moves on, not for every frame: that time is the tracker's.
        const now = video.duration ? Math.round((100 * t) / video.duration) / 100 : 1;
        if (now !== progress) setStatus({ kind: "running", progress: (progress = now) });
      }
      end(ws);
    } catch (err) {
      if (run.current !== mine) return;
      if (!(err instanceof Trouble)) {
        console.warn(err);
        // MediaPipe is of no use after an error of its own.
        if (trackers.current) closeTrackers.current?.(trackers.current);
        trackers.current = null;
      }
      const why = failure(err instanceof Trouble ? err.message : TRACKER_BROKE);
      const ws = socket.current;
      if (sent && ws?.readyState === WebSocket.OPEN) {
        broke.current = why; // the server may be behind, and what it reads is kept; no longer than SILENCE_MS in all
        return end(ws);
      }
      socket.current = null; // or closing it would be taken for a lost connection
      ws?.close();
      setStatus(why);
    }
  }

  function stop() {
    run.current++;
    clearTimeout(patience.current);
    socket.current?.close();
    socket.current = null;
    setStatus((s) => (s.kind === "running" ? { kind: "stopped" } : s));
  }

  function download() {
    const log = { video: name, rate, mirror, model, windows, glosses, sentences };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: "application/json" }));
    link.download = `${name.replace(/\.[^.]+$/, "") || "video"}-translation.json`;
    link.click();
    // Safari starts the download later, and finds nothing if the URL is gone by then.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }

  const running = status.kind === "running";
  const progress = running ? (status.progress ?? 0) : 0;
  const finished = status.kind === "done" || status.kind === "stopped";

  return (
    <Shell
      back="/translate"
      backLabel="Live translation"
      title="Translate a video"
      width="wide"
      description={
        <>
          Choose a recording of someone signing to see what the sign model reads in it. The video stays in your
          browser: the server gets only the points tracked in it.
        </>
      }
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
        <Card as="section" aria-label="Video and options" className="flex flex-col gap-5 text-sm">
          <Step number={1} title="Choose a video">
            <Field label="Video file" hint={name ? `Loaded: ${name}` : "Any video your browser can play."}>
              <FileInput accept="video/*" disabled={running} onChange={(e) => choose(e.target.files?.[0])} />
            </Field>
          </Step>
          <Step number={2} title="Options">
            <Field label="Frames per second">
              <Select value={rate} disabled={running} onChange={(e) => setRate(Number(e.target.value))}>
                {RATES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-col">
              <Switch
                label="Mirror the video"
                checked={mirror}
                disabled={running}
                onChange={(e) => {
                  setMirror(e.target.checked);
                  if (videoRef.current?.videoWidth) paint(e.target.checked);
                }}
              />
              <Switch
                label="Save sentences to my history"
                checked={save}
                disabled={running}
                onChange={(e) => setSave(e.target.checked)}
              />
            </div>
            <p className="text-xs text-muted">
              Mirror the video if it was recorded with a selfie camera that saves a mirrored picture; the live
              translator tracks the camera unmirrored. Sentences are only kept when you ask.
            </p>
          </Step>
          <Step number={3} title="Translate">
            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <Button onClick={stop} icon={<IconClose size={18} />}>
                  Stop
                </Button>
              ) : (
                <Button variant="primary" onClick={translate} disabled={!url || user === undefined || signedOut}>
                  {finished ? "Translate again" : "Translate"}
                </Button>
              )}
              {windows.length > 0 && (
                <Button onClick={download} icon={<IconDownload size={18} />}>
                  Download log (JSON)
                </Button>
              )}
            </div>
            {running && (
              <div className="flex items-center gap-3">
                <Meter
                  kind="progress"
                  value={progress}
                  max={1}
                  label="Translation progress"
                  valueText={percent(progress)}
                />
                <span className="w-10 text-right text-xs text-muted tabular-nums">{percent(progress)}</span>
              </div>
            )}
            <p role="status" className="text-xs text-muted empty:-mt-3">
              {running &&
                status.progress === null &&
                "Getting the hand tracker ready. The first time, about 20 MB is downloaded."}
              {status.kind === "done" && "Done."}
            </p>
            {!url && <p className="text-xs text-muted">Choose a video first.</p>}
          </Step>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          {status.kind === "error" && (
            <Callout tone="danger" role="alert">
              {status.message}
            </Callout>
          )}
          {status.kind === "signed-out" ? (
            <SignInPrompt role="alert" to="translate" />
          ) : (
            signedOut && <SignInPrompt to="translate" />
          )}
          {status.kind === "other-user" && <SomebodyElse />}

          {!url && (
            <EmptyState icon={<IconFilm size={24} />} title="No video chosen">
              The video appears here with the tracking drawn on it.
            </EmptyState>
          )}
          <div className={`relative w-full overflow-hidden rounded-card bg-stage ${url ? "" : "hidden"}`}>
            {/* The video is only a frame source; frames are shown on the canvas with the tracking on top. */}
            <video
              ref={videoRef}
              src={url ?? undefined}
              muted
              playsInline
              preload="auto"
              onLoadedData={(e) => (e.currentTarget.videoWidth ? void show(0) : refuse(NO_PICTURE))}
              onError={() => refuse(UNPLAYABLE)}
              className="hidden"
            />
            <canvas ref={canvasRef} className="h-auto max-h-[60svh] w-full object-contain" />
          </div>

          {model && <ModelNote model={model} />}

          {(glosses.length > 0 || sentences.length > 0 || finished) && (
            <section aria-labelledby="video-translation" className="flex flex-col gap-3">
              <SectionHeading id="video-translation" variant="eyebrow">
                Translation
              </SectionHeading>
              {sentences.length === 0 && glosses.length === 0 ? (
                <p className="text-sm text-muted">
                  {status.kind === "done" && !status.hand ? "No hand was seen in the video." : "No signs were recognised."}
                </p>
              ) : (
                <>
                  <ul aria-live="polite" className="flex flex-col gap-2">
                    {sentences.map((s, i) => (
                      <Card as="li" key={i} padding="sm" className="flex flex-col gap-2 sm:px-4">
                        <p className="text-lg font-medium">{s.sentence}</p>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                          <GlossTokens glosses={s.glosses} size="sm" />
                          <span className="tabular-nums">
                            · ended at {time(s.t)}
                            {s.from_model ? "" : " · plain glosses"}
                          </span>
                        </p>
                      </Card>
                    ))}
                  </ul>
                  <div className="flex flex-col gap-2">
                    <p className="text-xs text-muted">Each sign as it was read. Choose one to show that frame.</p>
                    <ol className="flex flex-wrap gap-2">
                      {glosses.map((g, i) => (
                        <li key={i}>
                          <Chip
                            onClick={() => show(g.t)}
                            disabled={running}
                            title="Show this frame"
                            className="font-mono"
                          >
                            {g.gloss} <span className="font-sans text-xs font-normal text-muted">{time(g.t)}</span>
                          </Chip>
                        </li>
                      ))}
                    </ol>
                  </div>
                </>
              )}
            </section>
          )}

          {windows.length > 0 && (
            <section aria-labelledby="video-windows" className="flex flex-col gap-3">
              <SectionHeading
                id="video-windows"
                variant="eyebrow"
                description="Each row is one look at the last second. A sign is counted once it is read the same way several times running. A dash means too little seen yet, no hands, or not confident enough."
              >
                What the model saw ({windows.length} windows)
              </SectionHeading>
              <div className="max-h-96 overflow-auto rounded-card border border-line bg-surface">
                <table className="w-full text-left font-mono text-sm">
                  <thead className="sticky top-0 bg-sunken text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-3 py-2 font-medium">Time</th>
                      <th className="px-3 py-2 font-medium">Read as</th>
                      <th className="px-3 py-2 font-medium">Top guesses</th>
                    </tr>
                  </thead>
                  <tbody
                    onClick={(e) => {
                      const row = (e.target as Element).closest("tr");
                      if (row) void show(windows[row.sectionRowIndex].t);
                    }}
                  >
                    {windows.map((w, i) => (
                      <WindowRow key={i} window={w} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <p className="text-sm">
            <TextLink href="/translate">Translate live from the camera</TextLink>
          </p>
        </div>
      </div>
    </Shell>
  );
}

/** Rendered once: there are hundreds of them before a video ends, and one more comes five times a second of it. */
const WindowRow = memo(function WindowRow({ window: { t, label, top } }: { window: Window }) {
  return (
    <tr
      className={`cursor-pointer border-b border-line last:border-0 hover:bg-sunken ${label ? "text-foreground" : "text-muted"}`}
    >
      <td className="px-3 py-1.5 tabular-nums">{time(t)}</td>
      <td className="px-3 py-1.5 font-semibold">{label ?? "–"}</td>
      <td className="px-3 py-1.5">{top.length ? top.map(([g, p]) => `${g} ${percent(p)}`).join(", ") : "–"}</td>
    </tr>
  );
});

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-line pb-5 last:border-0 last:pb-0">
      <h2 className="flex items-center gap-2.5 text-base font-semibold">
        <span
          aria-hidden
          className="flex size-6 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent-fg"
        >
          {number}
        </span>
        <span>
          <span className="sr-only">Step {number}: </span>
          {title}
        </span>
      </h2>
      {children}
    </div>
  );
}
