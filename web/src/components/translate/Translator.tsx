"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CameraStage, StagePill } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import {
  emptyFeed,
  type FrameFeed,
  landmarkCount,
  LandmarksPanel,
  type Prediction,
  PredictionsPanel,
} from "@/components/translate/DebugPanels";
import { LastSentence } from "@/components/translate/LastSentence";
import { SentenceList } from "@/components/translate/SentenceList";
import { ShouldersHint } from "@/components/translate/ShouldersHint";
import { type LiveSeen, TrainedSignsPanel } from "@/components/translate/TrainedSignsPanel";
import { StatusDot } from "@/components/ui/Badge";
import { Button, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { GlossTokens } from "@/components/ui/Gloss";
import { ModelNote } from "@/components/ui/ModelNote";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Shell } from "@/components/ui/Shell";
import { Announced, ServerUnreachable, SignInPrompt, SomebodyElse } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { usePageUser } from "@/hooks/useSession";
import { useScreenOn } from "@/hooks/useScreenOn";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import { type ModelInfo, type Translation, WS_URL } from "@/lib/api";
import { tooSlowToRead, watchRate } from "@/lib/frameRate";
import { watchBody } from "@/lib/handWatch";
import { addFinished, addPending, losePending, type PendingSentence, settlePending } from "@/lib/pendingSentences";
import { hush, speak as say, unlockSpeech, unlockSpeechLater, watchVoices } from "@/lib/speech";
import { type ConnectionState, openReconnecting, type ReconnectingSocket, TOO_MANY_TEXT } from "@/lib/reconnect";

type Link_ = "connecting" | ConnectionState;

/** Messages of the server's /ws/translate endpoint (server/app/ws/translate.py). */
type Message =
  | { type: "ready"; model: ModelInfo | null }
  | ({ type: "window" } & Prediction)
  | { type: "gloss"; gloss: string; glosses: string[] }
  /** A sentence has ended; its text follows with the same number. Older servers do not send this. */
  | { type: "writing"; number: number; glosses: string[] }
  | ({ type: "sentence"; number?: number } & Translation)
  | { type: "cleared" }
  | { type: "error"; code: string; message: string };

/**
 * The server answers a frame that comes this long after its last answer: twice
 * STRIDE_SECONDS (server/app/services/segmentation.py) and more. One that comes
 * sooner may get none, and none may follow it, as from a tab that is not in front.
 */
const ANSWERED_AFTER_MS = 500;

export function Translator() {
  const user = usePageUser();
  const socket = useRef<ReconnectingSocket | null>(null);
  const heardAt = useRef(0);
  const speakRef = useRef(false);
  // A sentence is being shown to somebody or corrected, so the hands in view are not signing.
  const awayRef = useRef(false);
  const onAway = useCallback((away: boolean) => void (awayRef.current = away), []);
  const [link, setLink] = useState<Link_>("connecting");
  useScreenOn(link === "open"); // nobody touches the phone while signing
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [glosses, setGlosses] = useState<string[]>([]);
  const [sentences, setSentences] = useState<Translation[]>([]);
  const [pending, setPending] = useState<PendingSentence[]>([]);
  const [speak, setSpeak] = useStoredFlag("speak-sentences", false);
  const [noVoice, setNoVoice] = useState(false);
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [prediction, setPrediction] = useState<Prediction | null>(null);
  const [live, setLive] = useState<LiveSeen>({});
  const [debug, setDebug] = useStoredFlag("debug-panels", true);
  const feed = useRef<FrameFeed>(emptyFeed());
  // Too slow for the server to have enough frames to read a sign from, which it does not say.
  const [slowRate, setSlowRate] = useState<number | null>(null);
  const [watch] = useState(() => watchRate(setSlowRate));
  const [noBody, setNoBody] = useState(false);
  const [lookForBody] = useState(() => watchBody(setNoBody));

  useEffect(() => {
    speakRef.current = speak;
    if (speak) return unlockSpeechLater(); // it may have been turned on in an earlier visit
    hush();
  }, [speak]);
  useEffect(() => (speak ? watchVoices(setNoVoice) : undefined), [speak]);

  useEffect(() => {
    if (user === undefined) return; // not known yet
    const onMessage = (data: string) => {
      heardAt.current = performance.now();
      const message: Message = JSON.parse(data);
      switch (message.type) {
        case "ready":
          setModel(message.model);
          setUnavailable(null); // there may have been none on an earlier visit
          setLink("open");
          break;
        case "window":
          setPrediction({ label: message.label, top: message.top });
          if (message.top.length) {
            const [gloss, score] = message.top[0];
            setLive((seen) => ({ ...seen, [gloss]: { score, count: (seen[gloss]?.count ?? 0) + 1 } }));
          }
          break;
        case "gloss":
          setGlosses(message.glosses);
          break;
        case "writing":
          setGlosses([]);
          setPending((list) => addPending(list, message.number, message.glosses));
          break;
        case "sentence":
          if (message.number === undefined) setGlosses([]);
          else setPending((list) => settlePending(list, message.number!));
          setSentences((list) => addFinished(list, message));
          if (speakRef.current) say(message.sentence);
          break;
        case "cleared":
          setGlosses([]);
          break;
        case "error":
          setUnavailable(message.message);
          break;
      }
    };
    const ws = openReconnecting(`${WS_URL}/ws/translate`, {
      message: onMessage,
      state: (state) => {
        if (state === "open") return; // counted as connected at "ready"
        setLink(state);
        setGlosses([]); // the server forgets an unfinished sentence with the connection
        setPending(losePending);
      },
    }, user);
    socket.current = ws;
    return () => {
      ws.close();
      socket.current = null;
      setPending(losePending);
      setLink("connecting"); // leaving the page only hides it; it may be shown again
      hush();
    };
  }, [user]);

  const onFrame = useCallback((frame: Float32Array) => {
    if (awayRef.current) return;
    feed.current.frame = frame;
    feed.current.sent++;
    feed.current.points += landmarkCount(frame);
    socket.current?.send(frame);
    const now = performance.now();
    if (now - heardAt.current > ANSWERED_AFTER_MS) socket.current?.expectAnswer();
    watch(now);
    lookForBody(frame, now);
  }, [lookForBody, watch]);

  const onVideoFrame = useCallback((presentedFrames: number) => {
    feed.current.videoFrames = presentedFrames;
  }, []);
  const onCamera = useCallback((settings: MediaTrackSettings) => {
    feed.current.cameraFps = settings.frameRate;
  }, []);

  const send = (type: "flush" | "clear") => socket.current?.send(JSON.stringify({ type }));

  const connection = {
    connecting: { tone: "warning", text: "Connecting…" },
    open: { tone: "success", text: "Connected" },
    reconnecting: { tone: "warning", text: "Reconnecting…" },
    "signed-out": { tone: "danger", text: "Signed out" },
    "other-user": { tone: "danger", text: "Not connected" },
    "too-many": { tone: "danger", text: "Not connected" },
    closed: { tone: "danger", text: "Not connected" },
  } as const;
  const linkState = connection[link];

  return (
    <Shell back="/" backLabel="Lessons" title="Translate" width="wide">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-card border border-line bg-surface px-4 py-2 shadow-card">
        <Switch
          checked={debug}
          onChange={(e) => setDebug(e.target.checked)}
          label="Show debug panels"
          description="Model predictions and landmarks"
        />
        <p className="inline-flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <StatusDot tone={linkState.tone} />
          Server: <span className="font-medium text-foreground">{linkState.text}</span>
        </p>
      </div>
      <div
        className={`grid grid-cols-1 gap-6 @min-[61rem]:items-start ${
          debug ? "@min-[61rem]:grid-cols-[18rem_minmax(0,1fr)_18rem]" : "@min-[61rem]:grid-cols-[18rem_minmax(0,1fr)]"
        }`}
      >
        <aside
          aria-label="Model predictions and trained words"
          className={`order-2 flex flex-col gap-6 @min-[61rem]:order-1 @min-[61rem]:sticky @min-[61rem]:top-4 ${
            debug ? "md:grid md:grid-cols-2 md:items-start @min-[61rem]:flex" : ""
          }`}>
          {debug && <PredictionsPanel prediction={prediction} />}
          <TrainedSignsPanel model={model} live={live} current={prediction?.top[0]?.[0] ?? null} />
        </aside>
        <div className="order-1 flex min-w-0 flex-col gap-6 @min-[61rem]:order-2">
          <CameraStage
            corner={
              <StagePill>
                <StatusDot tone={linkState.tone} />
                {linkState.text}
              </StagePill>
            }
          >
            <CameraTracker onFrame={onFrame} onVideoFrame={onVideoFrame} onCamera={onCamera} />
          </CameraStage>

          {unavailable ? (
            <Callout tone="warning" role="alert">
              {unavailable}
            </Callout>
          ) : link === "signed-out" ? (
            <SignInPrompt role="alert" to="translate" />
          ) : link === "other-user" ? (
            <SomebodyElse />
          ) : (
            <>
              {(link === "closed" || link === "too-many") && (
                <ServerUnreachable
                  message={link === "too-many" ? TOO_MANY_TEXT : undefined}
                  onRetry={() => socket.current?.retry()}
                />
              )}
              {link === "open" && slowRate !== null && (
                <Callout tone="warning" role="alert">
                  {tooSlowToRead(slowRate)}
                </Callout>
              )}
              <ShouldersHint missing={link === "open" && noBody} />
              <Card as="section" aria-labelledby="signs-so-far" className="flex flex-col gap-4">
                <SectionHeading id="signs-so-far" variant="eyebrow">
                  Signs so far
                </SectionHeading>
                <p aria-live="polite" className="flex min-h-10 items-center">
                  {glosses.length ? (
                    <GlossTokens glosses={glosses} size="lg" />
                  ) : (
                    <span className="text-sm text-muted">
                      {link === "open"
                        ? "Sign left- or right-handed. Pause to end a sentence."
                        : link === "reconnecting"
                          ? "Connection lost. Reconnecting… Finished sentences are kept."
                          : linkState.text}
                    </span>
                  )}
                </p>
                <LastSentence
                  sentence={sentences[0]}
                  user={user}
                  onAway={onAway}
                  onCorrected={(corrected) => {
                    setSentences((list) => list.map((s) => (s.id === corrected.id ? corrected : s)));
                    // Not if the page was left while it was being saved.
                    if (speak && socket.current && corrected.corrected) say(corrected.corrected);
                  }}
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line pt-4">
                  <Button variant="primary" onClick={() => glosses.length > 0 && send("flush")} aria-disabled={glosses.length === 0}>
                    End sentence
                  </Button>
                  <Button onClick={() => glosses.length > 0 && send("clear")} aria-disabled={glosses.length === 0}>
                    Clear
                  </Button>
                  <Switch
                    checked={speak}
                    onChange={(e) => {
                      if (e.target.checked) unlockSpeech();
                      setSpeak(e.target.checked);
                    }}
                    label="Speak sentences aloud"
                    className="sm:ml-auto"
                  />
                </div>
                <Announced>
                  {noVoice && <p className="text-sm text-muted">This browser has no voice, so sentences are not read aloud.</p>}
                </Announced>
              </Card>

              <ModelNote model={model} />

              <section aria-labelledby="sentences" className="flex flex-col gap-3">
                <SectionHeading id="sentences" variant="eyebrow">
                  Sentences
                </SectionHeading>
                <SentenceList pending={pending} sentences={sentences} />
              </section>
            </>
          )}

          <p className="text-sm text-muted">
            Your video stays in this browser. Only the text of each sentence is kept.{" "}
            <TextLink href="/translations">Past translations</TextLink>
            {" · "}
            <TextLink href="/translate/video">Translate a video instead</TextLink>
          </p>
        </div>
        {debug && (
          <aside aria-label="Landmark output" className="order-3 @max-[61rem]:overflow-x-auto @min-[61rem]:sticky @min-[61rem]:top-4 @min-[61rem]:max-h-[calc(100dvh-2rem)] @min-[61rem]:overflow-y-auto">
            <LandmarksPanel feed={feed} />
          </aside>
        )}
      </div>
    </Shell>
  );
}
