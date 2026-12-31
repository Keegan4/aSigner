"use client";

import { useSearchParams } from "next/navigation";

import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { NO_WAY_IN } from "@/components/ui/States";
import { useSession } from "@/hooks/useSession";

/** Where the server sends a sign-in that was cancelled, did not work or cannot (server/app/routes/auth.py). */
export function SignInFailed() {
  const how = useSearchParams().get("sign-in");
  const { me, waysIn } = useSession();
  const [way] = waysIn;
  // Only for somebody signed out: the address alone does not make it true.
  if (!how || me !== null) return null;
  return (
    <Callout
      tone="danger"
      role="alert"
      title="You are not signed in."
      actions={
        way && (
          <ButtonLink native href={way.href} variant="primary">
            {way.label}
          </ButtonLink>
        )
      }
    >
      {!way
        ? NO_WAY_IN
        : how === "set-up-wrong"
          ? "Sign-in with Google is set up wrongly on this server. Trying again will not help until whoever runs it has mended that."
          : "Signing in was cancelled or did not work. You can try again."}
    </Callout>
  );
}
