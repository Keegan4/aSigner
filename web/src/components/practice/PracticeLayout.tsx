import type { ReactNode } from "react";

import { TextLink } from "@/components/ui/Button";
import { Demo } from "@/components/ui/Shell";
import type { Sign } from "@/lib/api";
import { cn } from "@/lib/cn";

const CARD = "border border-line bg-surface p-4 shadow-card sm:p-5";

/**
 * The sign to make and the camera (`children`). On a phone the camera comes
 * straight after the sign's name, and what helps to make it below; beside the
 * camera, the name and the help are drawn as the one card they are.
 */
export function PracticeLayout({
  sign,
  picker,
  action,
  children,
}: {
  sign: Sign;
  /** A control that names the sign; without one the gloss always shows. */
  picker?: ReactNode;
  /** A small button for the sign, such as Skip. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="group/layout grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-y-0">
      {/* The clips cut each half's shadow off where the two meet. */}
      <section
        aria-label="Target sign"
        className={cn(
          CARD,
          "flex gap-x-4 gap-y-1 rounded-card max-lg:items-center max-lg:justify-between max-lg:flex-wrap lg:flex-col lg:gap-y-4 lg:rounded-b-none lg:border-b-0 lg:pb-4 lg:[clip-path:inset(-1rem_-1rem_0_-1rem)]",
        )}
      >
        {picker && <div className="min-w-0 max-lg:flex-1 max-lg:basis-40">{picker}</div>}
        <p
          className={cn(
            "font-mono text-3xl font-semibold tracking-tight break-all text-foreground lg:text-5xl",
            picker ? "hidden lg:block" : false,
          )}
          aria-hidden={picker ? true : undefined}
        >
          {sign.gloss}
        </p>
        {action && <div className="shrink-0 lg:hidden">{action}</div>}
        {/* Up here, so that a phone has it before the camera and not below it. After a miss it is with the result
            instead (PracticeSession.tsx). Its place here stays, so that nothing moves. */}
        {sign.sign_bank_url && (
          <div className="text-sm max-lg:basis-full group-has-[[data-sign-bank]]/layout:invisible short:basis-auto">
            <SignBankLink href={sign.sign_bank_url} className="max-lg:after:-bottom-5" />
          </div>
        )}
      </section>

      <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">{children}</div>

      <section
        aria-label="How to make it"
        className={cn(
          CARD,
          "flex flex-col gap-4 rounded-card lg:rounded-t-none lg:border-t-0 lg:pt-0 lg:[clip-path:inset(0_-1rem_-1rem_-1rem)]",
          sign.demo_path && "md:grid md:grid-cols-2 md:items-start md:gap-x-6 lg:flex lg:items-stretch",
        )}
      >
        {/* Beside the details on tablets, above them elsewhere. */}
        {sign.demo_path && (
          <div className="md:col-start-2 md:row-span-4 md:row-start-1">
            <Demo path={sign.demo_path} gloss={sign.gloss} />
          </div>
        )}
        <p className="text-sm text-muted">
          {sign.description ??
            (sign.demo_path ? "Description awaiting review by an SgSL signer." : "No demonstration or description here yet.")}
        </p>
        {sign.can_score && (
          <p className="text-sm text-muted">Left-handed or right-handed: the sign model reads both.</p>
        )}
        {action && <div className="-ml-3 hidden lg:flex">{action}</div>}
        <p className="border-t border-line pt-4 text-sm text-muted">
          Camera not tracking? <TextLink href="/check">Check it here</TextLink>
        </p>
      </section>
    </div>
  );
}

/** The page of the Sign Bank that shows a sign. `gloss` names it where "it" could be another. */
export function SignBankLink({ href, gloss = "it", className }: { href: string; gloss?: string; className?: string }) {
  return (
    <TextLink
      href={href}
      external
      // Room for a finger, which must not push the sign's name off a small screen.
      className={cn("relative max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-top-1", className)}
    >
      See {gloss} in the SgSL Sign Bank
    </TextLink>
  );
}
