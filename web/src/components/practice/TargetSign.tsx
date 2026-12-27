import type { ReactNode } from "react";

import { TextLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Demo } from "@/components/ui/Shell";
import type { Sign } from "@/lib/api";
import { cn } from "@/lib/cn";

/** The sign to make, beside the camera. `picker` is a control that names the sign; without one the gloss always shows. */
export function TargetSign({ sign, picker, children }: { sign: Sign; picker?: ReactNode; children?: ReactNode }) {
  return (
    <Card
      as="section"
      aria-label="Target sign"
      className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-x-6 lg:flex lg:items-stretch"
    >
      {picker}
      <p
        className={cn(
          "font-mono text-5xl font-semibold tracking-tight break-all text-foreground",
          picker ? "hidden lg:block" : false,
        )}
        aria-hidden={picker ? true : undefined}
      >
        {sign.gloss}
      </p>
      {/* Beside the details on tablets, under them elsewhere. */}
      <div className="md:col-start-2 md:row-span-4 md:row-start-1">
        <Demo path={sign.demo_path} gloss={sign.gloss} />
      </div>
      <p className="text-sm text-muted">{sign.description ?? "Description awaiting review by an SgSL signer."}</p>
      {sign.sign_bank_url && (
        <TextLink href={sign.sign_bank_url} external className="self-start text-sm">
          SgSL Sign Bank entry
        </TextLink>
      )}
      {children}
      <p className="border-t border-line pt-4 text-sm text-muted">
        Camera not tracking? <TextLink href="/check">Check it here</TextLink>
      </p>
    </Card>
  );
}
