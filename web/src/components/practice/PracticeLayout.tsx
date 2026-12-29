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
    <div className="grid gap-4 sm:gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-y-0">
      {/* The clips cut each half's shadow off where the two meet. */}
      <section
        aria-label="Target sign"
        className={cn(
          CARD,
          "flex gap-4 rounded-card max-lg:items-center max-lg:justify-between lg:flex-col lg:rounded-b-none lg:border-b-0 lg:pb-4 lg:[clip-path:inset(-1rem_-1rem_0_-1rem)]",
        )}
      >
        {picker && <div className="min-w-0 flex-1">{picker}</div>}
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
      </section>

      <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">{children}</div>

      <section
        aria-label="How to make it"
        className={cn(
          CARD,
          "flex flex-col gap-4 rounded-card md:grid md:grid-cols-2 md:items-start md:gap-x-6 lg:flex lg:items-stretch lg:rounded-t-none lg:border-t-0 lg:pt-0 lg:[clip-path:inset(0_-1rem_-1rem_-1rem)]",
        )}
      >
        {/* Beside the details on tablets, above them elsewhere. */}
        <div className="md:col-start-2 md:row-span-4 md:row-start-1">
          <Demo path={sign.demo_path} gloss={sign.gloss} />
        </div>
        <p className="text-sm text-muted">{sign.description ?? "Description awaiting review by an SgSL signer."}</p>
        {sign.sign_bank_url && (
          <TextLink href={sign.sign_bank_url} external className="self-start text-sm">
            SgSL Sign Bank entry
          </TextLink>
        )}
        {action && <div className="hidden lg:flex">{action}</div>}
        <p className="border-t border-line pt-4 text-sm text-muted">
          Camera not tracking? <TextLink href="/check">Check it here</TextLink>
        </p>
      </section>
    </div>
  );
}
