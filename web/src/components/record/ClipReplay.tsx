"use client";

import { FrameReplay } from "@/components/camera/FrameReplay";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { type Clip, clipFrames, handText } from "@/lib/clips";

/** A saved clip as a drawing. A clip does not say what shape the camera's picture had. */
export function ClipReplay({ user, label, clip }: { user: number; label: string; clip: Clip }) {
  const { state, retry } = useLoad(() => clipFrames(user, label, clip.id));
  if (state.status === "loading") return <LoadingBlock label="Loading the clip…" lines={2} />;
  if (state.status === "error") return <ServerUnreachable message={state.message} onRetry={retry} />;
  if (!state.data) return <SignInPrompt to="see your clips" />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">{handText(state.data)}</p>
      <FrameReplay frames={state.data} fps={clip.fps || 30} />
    </div>
  );
}
