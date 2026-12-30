"use client";

import type { ReactNode } from "react";

import { ButtonLink, Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { IconRefresh, IconSignIn } from "@/components/ui/Icons";
import { Skeleton } from "@/components/ui/Skeleton";
import { useSession } from "@/hooks/useSession";
import { visibleMain } from "@/lib/focusMain";
import { SOMEBODY_ELSE } from "@/lib/request";

export const NO_WAY_IN = "Signing in is not set up on this server yet.";

/**
 * "Sign in to …". `to` finishes the sentence, for example "see your progress". The link is a plain
 * anchor: the server redirects the page. It is in the HTML before it is known which ways to sign in
 * there are, so what takes its place is as high.
 */
export function SignInPrompt({ to, role }: { to: string; role?: "alert" }) {
  const [way] = useSession().waysIn;
  return (
    <Callout
      tone="info"
      role={role}
      icon={<IconSignIn size={20} />}
      title={`Sign in to ${to}.`}
      actions={
        way ? (
          <ButtonLink native href={way.href} variant="primary" size="md">
            {way.label}
          </ButtonLink>
        ) : (
          <p className="flex min-h-11 items-center leading-snug pointer-fine:min-h-10">{NO_WAY_IN}</p>
        )
      }
    />
  );
}

const LOST = "The connection to the aSigner server was lost and could not be made again.";

/**
 * Something the page needs could not be had: `message` says what (useLoad gives
 * one), or that a live connection dropped for good. `onRetry` tries again in
 * place, without a reload that would lose the rest of the page.
 */
export function ServerUnreachable({ message = LOST, onRetry }: { message?: ReactNode; onRetry: () => void }) {
  return (
    <Callout
      tone="danger"
      role="alert"
      actions={
        <Button
          size="sm"
          icon={<IconRefresh size={16} />}
          onClick={() => {
            visibleMain()?.focus({ preventScroll: true }); // this button is about to go
            onRetry();
          }}
        >
          Try again
        </Button>
      }
    >
      {message}
    </Callout>
  );
}

/**
 * The server refused to act, because the user the page was opened for is no longer
 * the one signed in. Only the whole page afresh is right for whoever is.
 */
export function SomebodyElse() {
  return (
    <Callout
      tone="warning"
      role="alert"
      actions={
        <Button size="sm" icon={<IconRefresh size={16} />} onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      }
    >
      {SOMEBODY_ELSE} Reload it to go on as them, or sign in again as yourself.
    </Callout>
  );
}

/** What came of something asked of the server for the user the page was opened for. */
export type Failure = { text: string; otherUser?: boolean };

export function Failed({ text, otherUser }: Failure) {
  if (otherUser) return <SomebodyElse />;
  return (
    <Callout tone="danger" role="alert">
      {text}
    </Callout>
  );
}

/** A loading placeholder with a spoken "Loading…". `lines` sets how much space it holds. */
export function LoadingBlock({ label = "Loading…", lines = 3 }: { label?: string; lines?: number }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-6 w-1/3" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={i % 2 ? "h-4 w-2/3" : "h-4 w-full"} />
      ))}
    </div>
  );
}

/**
 * For what comes up by itself and is to be read out. It is always there, because a region that
 * comes with its text is not sure to be. Empty, its margin takes back the gap of a parent with `gap-4`.
 */
export function Announced({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="empty:-mt-4">
      {children}
    </div>
  );
}

/** For what went wrong with something in a long list: said above it, and in sight wherever in it the reader is. */
export function InSight({ children }: { children: ReactNode }) {
  return <div className="sticky top-4 z-10 rounded-control shadow-raised">{children}</div>;
}
