"use client";

import { type ComponentProps, useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { useCameraEnd } from "@/hooks/useCameraEnd";
import { useCameraRuns } from "@/hooks/useCameraRuns";
import { useLoad } from "@/hooks/useLoad";
import { RequestError } from "@/lib/request";
import { trackingAsked } from "@/lib/trackingAhead";

type Tracker = typeof import("@/components/camera/CameraTracker").CameraTracker;

/** The code alone; the tracking models come later. */
const TIMEOUT_MS = 30_000;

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

function loadTracker(): Promise<Tracker> {
  if (!hasWebGL()) return Promise.reject(new RequestError(NO_WEBGL));
  trackingAsked();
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
 * A camera that has ended is started again, and `onEnd` called.
 */
export function CameraTracker({ onFrame, onEnd, ...props }: ComponentProps<Tracker> & { onEnd?: () => void }) {
  const [runs, running, ended] = useCameraRuns();
  const [start, setStart] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const picture = useCameraEnd(box, () => {
    ended();
    onEnd?.();
    setStart((n) => n + 1);
  });
  const seen = useCallback(
    (frame: Float32Array) => {
      running();
      picture();
      onFrame?.(frame);
    },
    [onFrame, picture, running],
  );
  return (
    <div ref={box} className="@container relative">
      <LoadedTracker key={start} {...props} onFrame={seen} />
      {!runs && (
        // On the picture, so that nothing moves when it goes; below it where the text is too large for that.
        <p className="mt-2 text-xs text-muted @min-[17rem]:absolute @min-[17rem]:inset-x-2 @min-[17rem]:bottom-2 @min-[17rem]:mt-0 @min-[17rem]:text-center @min-[17rem]:text-balance @min-[17rem]:text-on-stage">
          Your video stays in this browser. The server gets only the points tracked in it.
        </p>
      )}
    </div>
  );
}

function LoadedTracker(props: ComponentProps<Tracker>) {
  const { state, retry } = useLoad(loadTracker);
  if (state.status === "ready") {
    const Tracker = state.data;
    return <Tracker {...props} />;
  }
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-card bg-stage p-6 text-center text-sm text-on-stage">
      {state.status === "loading" ? (
        // The same box and words as CameraTracker's own loading state, so nothing moves when it takes over.
        <>
          <span aria-hidden className="spinner size-6 text-on-stage-muted" />
          <p role="status" className="max-w-sm">
            Starting camera and loading models…
          </p>
        </>
      ) : (
        <>
          <p role="alert" className="max-w-sm">
            {state.message}
          </p>
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        </>
      )}
    </div>
  );
}
