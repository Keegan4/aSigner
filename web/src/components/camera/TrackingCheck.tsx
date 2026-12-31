"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CameraStage } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import { StatusDot } from "@/components/ui/Badge";
import { IconEye, IconEyeOff, IconShield } from "@/components/ui/Icons";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Shell } from "@/components/ui/Shell";
import { Stat, StatGrid } from "@/components/ui/Stat";
import { ServerUnreachable } from "@/components/ui/States";
import { WS_URL } from "@/lib/api";
import { type ConnectionState, openReconnecting, type ReconnectingSocket, TOO_MANY_TEXT } from "@/lib/reconnect";
import { MIN_FRAMES } from "@/lib/frameRate";
import { FACE, LEFT_HAND, POSE, RIGHT_HAND } from "@/lib/tracking/features";

/** The page renders for these; the time is the tracker's. */
const SEEN_EVERY_MS = 150;

const NOTHING = { left: false, right: false, body: false, face: false };

const present = (frame: Float32Array, start: number, length: number) =>
  frame.subarray(start, start + length).some((v) => v !== 0);

export function TrackingCheck() {
  const socket = useRef<ReconnectingSocket | null>(null);
  const sent = useRef(0);
  const lookedAt = useRef(0);
  const [link, setLink] = useState<ConnectionState | "connecting">("connecting");
  const [acked, setAcked] = useState(0);
  const [fps, setFps] = useState(0);
  const [seen, setSeen] = useState(NOTHING);

  useEffect(() => {
    const ws = openReconnecting(`${WS_URL}/ws/echo`, {
      state: setLink,
      message: (data) => setAcked(JSON.parse(data).frames),
    });
    socket.current = ws;
    return () => ws.close();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setFps(sent.current);
      if (sent.current === 0) setSeen(NOTHING); // the camera has stopped
      sent.current = 0;
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const onFrame = useCallback((frame: Float32Array) => {
    sent.current += 1;
    // Now and then, by the clock: a slow device may not track five frames a second.
    const now = performance.now();
    if (now - lookedAt.current > SEEN_EVERY_MS) {
      lookedAt.current = now;
      setSeen({
        left: present(frame, LEFT_HAND, 63),
        right: present(frame, RIGHT_HAND, 63),
        body: present(frame, POSE, 75),
        face: present(frame, FACE, 52),
      });
    }
    socket.current?.send(frame);
    socket.current?.expectAnswer(); // now and then
  }, []);

  const linkText = {
    connecting: "Connecting…",
    reconnecting: "Reconnecting…",
    open: `Connected, ${acked} frames received`,
    "signed-out": "Not checked, because you are signed out",
    "too-many": "Not connected: this account is open in too many tabs or on too many devices",
    "other-user": "Not connected",
    closed: "Not connected",
  }[link];
  const linkTone = {
    connecting: "warning",
    reconnecting: "warning",
    open: "success", "signed-out": "neutral",
    "too-many": "danger", "other-user": "danger",
    closed: "danger",
  } as const;

  return (
    <Shell
      back="/"
      backLabel="Lessons"
      title="Camera check"
      width="default"
      description="Your head, shoulders and both hands should be in the picture. Face the camera, level with you: seen from the side, from above or from below, signs are misread more often."
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <CameraStage>
          <CameraTracker onFrame={onFrame} />
        </CameraStage>
        <div className="flex flex-col gap-4">
          <section aria-labelledby="check-seen" className="flex flex-col gap-3">
            <SectionHeading id="check-seen" variant="eyebrow">
              What the camera sees
            </SectionHeading>
            <StatGrid columns={2}>
              <Seen label="Left hand" seen={seen.left} />
              <Seen label="Right hand" seen={seen.right} />
              <Seen label="Body" seen={seen.body} />
              <Seen label="Face" seen={seen.face} />
            </StatGrid>
          </section>
          <section aria-labelledby="check-link" className="flex flex-col gap-3">
            <SectionHeading id="check-link" variant="eyebrow">
              Tracking and server
            </SectionHeading>
            <StatGrid columns={2}>
              <Stat
                className="col-span-full"
                label="Tracking rate"
                size="sm"
                value={`${fps} ${fps === 1 ? "frame" : "frames"} a second`}
                hint={`Reading a sign takes at least ${MIN_FRAMES}.`}
              />
              <Stat
                className="col-span-full"
                label="Server"
                size="sm"
                icon={<StatusDot tone={linkTone[link]} />}
                tone={linkTone[link] === "warning" ? "neutral" : linkTone[link]}
                value={linkText}
              />
            </StatGrid>
            {(link === "closed" || link === "too-many") && (
              <ServerUnreachable
                message={link === "too-many" ? TOO_MANY_TEXT : undefined}
                onRetry={() => socket.current?.retry()}
              />
            )}
          </section>
          <p className="flex gap-2 text-sm text-muted">
            <IconShield size={18} className="mt-0.5" />
            Only the points tracked on your hands, body and face are sent. Your video stays in this browser.
          </p>
        </div>
      </div>
    </Shell>
  );
}

function Seen({ label, seen }: { label: string; seen: boolean }) {
  return (
    <Stat
      label={label}
      size="sm"
      tone={seen ? "success" : "neutral"}
      value={
        <span className="inline-flex items-center gap-1.5">
          {seen ? <IconEye size={18} /> : <IconEyeOff size={18} className="text-muted" />}
          {seen ? "Seen" : "Not seen"}
        </span>
      }
    />
  );
}
