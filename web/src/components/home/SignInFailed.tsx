"use client";

import { useSearchParams } from "next/navigation";

import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { useSession } from "@/hooks/useSession";

/** Where the server sends a sign-in that was cancelled or did not work (server/app/routes/auth.py). */
export function SignInFailed() {
  const failed = useSearchParams().get("sign-in") === "failed";
  const { me } = useSession();
  // Only for somebody signed out: the address alone does not make it true.
  if (!failed || me !== null) return null;
  return (
    <Callout
      tone="danger"
      role="alert"
      title="You are not signed in."
      actions={
        <ButtonLink native href="/api/auth/login" variant="primary">
          Sign in with Google
        </ButtonLink>
      }
    >
      Signing in was cancelled or did not work. You can try again.
    </Callout>
  );
}
