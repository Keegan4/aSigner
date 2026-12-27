"use client";

import dynamic from "next/dynamic";

import { Button } from "@/components/ui/Button";

/**
 * CameraTracker, loaded when it is first shown. Import it from here: a static
 * import puts MediaPipe in the page's own code, which Next.js prefetches for
 * every link in view, so pages with no camera downloaded it too.
 */
export const CameraTracker = dynamic(
  () => import("@/components/camera/CameraTracker").then((m) => m.CameraTracker, () => LoadFailed),
  { ssr: false, loading: Loading },
);

/** The same box and words as CameraTracker's own loading state, so nothing moves when it takes over. */
function Loading() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-card bg-stage p-6 text-center text-sm text-on-stage">
      <span aria-hidden className="spinner size-6 text-on-stage-muted" />
      <p role="status" className="max-w-sm">
        Starting camera and loading models…
      </p>
    </div>
  );
}

/** Offline, or a new version was deployed since the page was opened. */
function LoadFailed() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-3 rounded-card bg-stage p-6 text-center text-sm text-on-stage">
      <p role="alert" className="max-w-sm">
        The camera view could not be loaded. Check your connection and reload.
      </p>
      <Button size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}
