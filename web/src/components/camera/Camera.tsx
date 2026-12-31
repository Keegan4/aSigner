"use client";

import { type ComponentProps, createContext, type ReactNode, useCallback, useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { useCameraEnd } from "@/hooks/useCameraEnd";
import { useCameraRuns } from "@/hooks/useCameraRuns";
import { useLoad } from "@/hooks/useLoad";
import { type CameraTrouble, cameraTrouble, KEEPS_STOPPING, NOT_COMING, STOPPED } from "@/lib/cameraTrouble";
import { visibleMain } from "@/lib/focusMain";
import { retryDelay } from "@/lib/reconnect";
import { request, RequestError } from "@/lib/request";
import { TRACKING_FILES, TRACKING_MB, trackingAsked, watchTracking } from "@/lib/trackingAhead";
import { inCameraShape } from "@/lib/videoShape";

type Tracker = typeof import("@/components/camera/CameraTracker").CameraTracker;

/** The code alone; the tracking models come later. */
const TIMEOUT_MS = 30_000;

/** How long the camera may take before something is said, and starting it again is offered if the hand tracker is there. */
const LONG_MS = 60_000;

/** The same while the tracker is on its way, from the last file of it that came. Thirty on one line wait this long for one. */
const STUCK_MS = 180_000;

/** After this it is said how much of the hand tracker has come. From the browser's cache it is there sooner. */
const SHOW_LOADED_MS = 3000;

/** A camera that ends this soon after it last did has not come back for good, and is started so often by itself. */
const SOON_MS = 20_000;
const MOST_STARTS = 3;
/** So often a download that failed is begun again by itself. */
const MOST_DOWNLOADS = 5;

const NO_WEBGL =
  "Hand tracking needs WebGL, which this browser does not offer. Turn on graphics or hardware acceleration in its settings, or use another browser.";

let webgl = false;

/** MediaPipe cannot do without it, on the processor either, and says so in a page of C++ after 20 MB and the camera. */
function hasWebGL(): boolean {
  if (webgl) return true; // a browser allows only so many contexts at once
  const canvas = document.createElement("canvas");
  webgl = Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  return webgl;
}

/** For a button that goes when it is pressed. */
const leaveButton = () => visibleMain()?.focus({ preventScroll: true });

/** The drawing has the size the picture began with, and would be stretched once a phone is turned. */
function keepSize(drawing?: HTMLCanvasElement | null, video?: HTMLVideoElement | null) {
  if (!drawing || !video?.videoWidth) return;
  if (drawing.width !== video.videoWidth) drawing.width = video.videoWidth;
  if (drawing.height !== video.videoHeight) drawing.height = video.videoHeight;
}

/** True while it is not known yet whether the camera is to be started: its place is there, and nothing is asked for. */
export const CameraWaits = createContext(false);

function loadTracker(): Promise<Tracker> {
  if (!hasWebGL()) return Promise.reject(new RequestError(NO_WEBGL));
  void trackingAsked();
  return new Promise((resolve, reject) => {
    const failed = () => reject(new RequestError("The camera view could not be loaded. Check your connection."));
    const timer = setTimeout(failed, TIMEOUT_MS);
    import("@/components/camera/CameraTracker")
      .then((m) => resolve(m.CameraTracker), failed)
      .finally(() => clearTimeout(timer));
  });
}

/**
 * CameraTracker, loaded when it is first shown. Import it from here: a static
 * import puts MediaPipe in the page's own code, which Next.js prefetches for
 * every link in view, so pages with no camera downloaded it too. It is not
 * `next/dynamic`, because that never asks again for code that failed to load.
 *
 * Until the first frame it also says where the video goes, since that is when
 * the browser asks for the camera.
 *
 * A camera that has ended is started again, and `onEnd` called. One that cannot be started says why and is tried
 * again when asked, and once by itself whenever the page is come back to: whoever took it may have given it back.
 *
 * Frames are passed on as they would be in a 4:3 picture, which is what the model knows, whatever the camera gives.
 */
export function CameraTracker({ onFrame, onVideoFrame, onEnd, ...props }: ComponentProps<Tracker> & { onEnd?: () => void }) {
  const held = useContext(CameraWaits);
  const [runs, running, ended] = useCameraRuns();
  const [start, setStart] = useState(0);
  /** The same, but at once: the camera before may give one more picture until it is off the page. */
  const latestStart = useRef(0);
  const [trouble, setTrouble] = useState<CameraTrouble | null>(null);
  const [long, setLong] = useState(false);
  const [stuck, setStuck] = useState(false);
  /** How much of the hand tracker has come. */
  const [mb, setMb] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const endedAt = useRef(-Infinity);
  const soon = useRef(0);
  const downloads = useRef(0);

  const startAgain = useCallback(() => {
    setTrouble(null);
    setLong(false);
    setStuck(false);
    setStart((latestStart.current += 1));
  }, []);
  const [tracked, shown, stopped] = useCameraEnd(box, () => {
    latestStart.current += 1;
    ended();
    onEnd?.();
    const now = Date.now();
    soon.current = now - endedAt.current < SOON_MS ? soon.current + 1 : 1;
    endedAt.current = now;
    if (soon.current > MOST_STARTS) setTrouble(KEEPS_STOPPING);
    else startAgain();
  });
  const ask = () => {
    leaveButton();
    soon.current = downloads.current = 0;
    startAgain();
  };
  const latestStopped = useRef(stopped);
  useEffect(() => {
    latestStopped.current = stopped;
  });
  const failed = useCallback((said: string) => {
    if (said.includes(STOPPED)) latestStopped.current();
    else setTrouble(cameraTrouble(said));
  }, []);

  // Not after a refusal: the browser might ask the same question each time.
  const back = useEffectEvent(() => {
    if (document.visibilityState === "hidden" || !trouble || trouble.refused) return;
    soon.current = 0;
    startAgain();
  });
  useEffect(() => {
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      setTrouble(null); // the page is left, and the camera begins afresh when it is shown again
      setLong(false);
      setStuck(false);
    };
  }, []);

  // A class that loses its Wi-Fi is not to press thirty buttons. The camera is asked for only once the server answers, or
  // it would go on and off meanwhile.
  const lost = trouble?.lost ?? false;
  useEffect(() => {
    if (!lost) return;
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    let tried = 1 + downloads.current;
    const look = async () => {
      clearTimeout(timer);
      const there = { method: "HEAD", cache: "no-store" } as const;
      const answer = document.visibilityState === "hidden" ? null : await request(TRACKING_FILES[0], there).catch(() => null);
      if (left) return;
      if (!answer?.ok) wait();
      else if (downloads.current++ < MOST_DOWNLOADS) startAgain();
      else setTrouble(NOT_COMING);
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(look, retryDelay(tried++));
    };
    wait();
    window.addEventListener("online", look);
    return () => {
      left = true;
      clearTimeout(timer);
      window.removeEventListener("online", look);
    };
  }, [lost, startAgain]);

  const waits = !runs && !trouble;
  useEffect(() => {
    if (!waits) return;
    // Unless it is this code that did not load, which says so and has a button of its own.
    const timer = setTimeout(() => setLong(!box.current?.querySelector('[role="alert"]')), LONG_MS);
    return () => clearTimeout(timer);
  }, [waits, start]);
  useEffect(() => (waits ? watchTracking(setMb) : undefined), [waits]);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setStuck(true), mb === TRACKING_MB ? LONG_MS : STUCK_MS);
    return () => clearTimeout(timer);
  }, [waits, start, mb]);

  const seen = useCallback(
    (frame: Float32Array) => {
      if (start !== latestStart.current) return;
      running();
      tracked();
      downloads.current = 0;
      // Asked each time: a phone that is turned changes the picture's shape while the camera runs.
      const video = box.current?.querySelector("video");
      onFrame?.(video ? inCameraShape(frame, video.videoWidth, video.videoHeight) : frame);
      keepSize(box.current?.querySelector("canvas"), video);
    },
    [onFrame, running, start, tracked],
  );
  const videoFrame = useCallback(
    (presented: number) => {
      if (start === latestStart.current) shown();
      onVideoFrame?.(presented);
    },
    [onVideoFrame, shown, start],
  );
  return (
    // All of the picture is shown, with bars beside one that is not 4:3. CameraTracker would cut an upright one off
    // above and below, hands included, and stretch the drawing over what is left.
    <div ref={box} className="@container [&_canvas]:object-contain [&_video]:object-contain">
      <div className="relative">
        {trouble ? (
          <NoPicture message={trouble.text} onRetry={ask} />
        ) : held ? (
          <Starting />
        ) : (
          <LoadedTracker key={start} {...props} onFrame={seen} onVideoFrame={videoFrame} onFail={failed} />
        )}
        {waits && (
          // On the picture, so that nothing moves when it goes; below it where the text is too large for that.
          <p className="mt-2 text-xs text-muted @min-[17rem]:absolute @min-[17rem]:inset-x-2 @min-[17rem]:bottom-2 @min-[17rem]:mt-0 @min-[17rem]:text-center @min-[17rem]:text-balance @min-[17rem]:text-on-stage">
            <Loaded key={start} mb={mb} />
            Your video stays in this browser. The server gets only the points tracked in it.
          </p>
        )}
      </div>
      <div role="status">
        {waits && long && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
            <p className="flex-1 basis-60">
              {stuck
                ? "This is taking long. Allow the camera if the browser asks. If nothing happens, start again."
                : `Allow the camera if the browser asks. ${
                    mb === TRACKING_MB
                      ? "The hand tracker is loaded and takes a moment to start."
                      : "The first time, the hand tracker takes some minutes on a slow connection, or when many load it over one Wi-Fi. Keep this page open."
                  }`}
            </p>
            {stuck && (
              <Button size="sm" onClick={ask}>
                Start again
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** How much of the hand tracker has come. Not on a picture that is too small for it, where it would move what is below. */
function Loaded({ mb }: { mb: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SHOW_LOADED_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <span className="mb-1 hidden tabular-nums @min-[17rem]:block">
      {mb === TRACKING_MB
        ? "The hand tracker is loaded."
        : `Hand tracker: ${Math.round(mb)} of ${Math.round(TRACKING_MB)} MB loaded.`}
    </span>
  );
}

/** `onFail` is told what CameraTracker says when it gives up. It says so on the screen alone, as an alert. */
function LoadedTracker({ onFail, ...props }: ComponentProps<Tracker> & { onFail: (said: string) => void }) {
  const { state, retry } = useLoad(loadTracker);
  const watch = useCallback(
    (box: HTMLDivElement) => {
      const look = () => {
        const alert = box.querySelector('[role="alert"]');
        if (alert) onFail(alert.textContent ?? "");
      };
      const changes = new MutationObserver(look);
      changes.observe(box, { subtree: true, childList: true, attributeFilter: ["role"] });
      return () => changes.disconnect();
    },
    [onFail],
  );
  if (state.status === "ready") {
    const Tracker = state.data;
    return (
      <div ref={watch}>
        <Tracker {...props} />
      </div>
    );
  }
  if (state.status === "error") {
    const again = () => {
      leaveButton();
      retry();
    };
    return <NoPicture message={state.message} onRetry={again} />;
  }
  return <Starting />;
}

/** The same box and words as CameraTracker's own loading state, so nothing moves when it takes over. */
const Starting = () => (
  <Stage>
    <span aria-hidden className="spinner size-6 text-on-stage-muted" />
    <p role="status" className="max-w-sm">
      Starting camera and loading models…
    </p>
  </Stage>
);

function NoPicture({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Stage>
      {/* Room for what CameraStage has in its corner, when large text fills the picture. */}
      <p role="alert" className="max-w-sm pt-6">
        {message}
      </p>
      <Button size="sm" onClick={onRetry}>
        Try again
      </Button>
    </Stage>
  );
}

const Stage = ({ children }: { children: ReactNode }) => (
  <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-card bg-stage p-6 text-center text-sm text-on-stage">
    {children}
  </div>
);
