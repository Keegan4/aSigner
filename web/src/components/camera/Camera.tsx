"use client";

import type { ComponentProps } from "react";

import { Button } from "@/components/ui/Button";
import { useLoad } from "@/hooks/useLoad";
import { RequestError } from "@/lib/request";
import { trackingAsked } from "@/lib/trackingAhead";

type Tracker = typeof import("@/components/camera/CameraTracker").CameraTracker;

/** The code alone; the tracking models come later. */
const TIMEOUT_MS = 30_000;

function loadTracker(): Promise<Tracker> {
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
 */
export function CameraTracker(props: ComponentProps<Tracker>) {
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
