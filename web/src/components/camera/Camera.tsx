"use client";

import { type ComponentProps, useCallback, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { useCameraEnd } from "@/hooks/useCameraEnd";
import { useLoad } from "@/hooks/useLoad";
import { RequestError } from "@/lib/request";

type Tracker = typeof import("@/components/camera/CameraTracker").CameraTracker;

/** The code alone; the tracking models come later. */
const TIMEOUT_MS = 30_000;

function loadTracker(): Promise<Tracker> {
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
 * A camera that has ended is started again, and `onEnd` called.
 */
export function CameraTracker({ onFrame, onEnd, ...props }: ComponentProps<Tracker> & { onEnd?: () => void }) {
  const { state, retry } = useLoad(loadTracker);
  const [start, setStart] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const picture = useCameraEnd(box, () => {
    onEnd?.();
    setStart((n) => n + 1);
  });
  const seen = useCallback(
    (frame: Float32Array) => {
      picture();
      onFrame?.(frame);
    },
    [onFrame, picture],
  );
  if (state.status === "ready") {
    const Tracker = state.data;
    return (
      <div ref={box}>
        <Tracker key={start} {...props} onFrame={seen} />
      </div>
    );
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
