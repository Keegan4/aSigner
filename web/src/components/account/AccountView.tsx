"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { DeleteAccount } from "@/components/account/DeleteAccount";
import { DownloadData } from "@/components/account/DownloadData";
import { SignOutEverywhere } from "@/components/account/SignOutEverywhere";
import { ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Shell } from "@/components/ui/Shell";
import { Stat, StatGrid } from "@/components/ui/Stat";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type Stored } from "@/lib/api";

/** What is stored for the signed-in user, a copy of it, and the end of it. */
export function AccountView() {
  const deleted = useSearchParams().has("deleted");
  const { state, retry } = useLoad(() => getJson<Stored>("/api/me/stored"));

  if (state.status !== "ready" || !state.data) {
    // Only for somebody signed out: the address alone does not make it true.
    if (state.status === "ready" && deleted) return <Deleted />;
    return (
      <Shell title="Your account">
        {state.status === "loading" ? (
          <LoadingBlock lines={5} />
        ) : state.status === "error" ? (
          <ServerUnreachable message={state.message} onRetry={retry} />
        ) : (
          <SignInPrompt to="see what is stored for you" />
        )}
      </Shell>
    );
  }

  const { id, name, email, attempts, progress, translations, clips } = state.data;
  return (
    <Shell title="Your account" description={`Signed in as ${name ? `${name} (${email})` : email}.`}>
      <Section id="stored" title="What is stored">
        <StatGrid columns={4}>
          <Stat label="Practice attempts" value={attempts.toLocaleString("en")} />
          <Stat label="Signs practised" value={progress.toLocaleString("en")} />
          <Stat label="Translations" value={translations.toLocaleString("en")} />
          <Stat label="Recorded clips" value={clips.toLocaleString("en")} />
        </StatGrid>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm marker:text-muted">
          <li>
            <strong className="font-semibold">Profile:</strong> your name, email address, account number and the link to
            your picture, all from Google, when you joined, and since when each of your browsers has been signed in.
          </li>
          <li>
            <strong className="font-semibold">Practice:</strong> the sign, what it was read as, the
            score and the time of each attempt, and for each sign how well you know it and when it is due. Your movements
            are scored and not kept.
          </li>
          <li>
            <strong className="font-semibold">Translations:</strong> the signs that were read, the sentence, your
            correction of it if you made one, and the time. You can delete them one by one under <TextLink href="/translations">Past translations</TextLink>.
          </li>
          <li>
            <strong className="font-semibold">Recorded clips:</strong> what you saved on{" "}
            <TextLink href="/record">Record training clips</TextLink>, as points on your hands, body and face, for training
            the sign model. You can look at them and delete them under{" "}
            <TextLink href="/record/clips">Your recorded clips</TextLink>.
          </li>
        </ul>
        <p className="text-sm text-muted">Video never leaves your browser, so none is stored.</p>
        <Callout tone="neutral" role="note" title="Takes from “Help train the sign model” are not part of your account">
          They are anonymous: nothing says whose they are. So they are not counted here, not in the download, and{" "}
          <strong className="font-semibold">not deleted with your account</strong>.
        </Callout>
      </Section>

      <Section id="download" title="Download your data">
        <p className="text-sm">
          One JSON file with your profile, attempts, progress and translations. The clips themselves are left out; the file
          says how many there are for each sign.
        </p>
        <DownloadData key={id} userId={id} />
      </Section>

      <Section id="sessions" title="Sign out everywhere">
        <p className="text-sm">
          Use this if you are still signed in on a device that you no longer have, or that others use. It signs you out
          there, in all other browsers and in this one. “Sign out” at the top does it for this browser alone.
        </p>
        <SignOutEverywhere key={id} userId={id} />
      </Section>

      <Section id="delete" title="Delete your account">
        <DeleteAccount key={id} userId={id} />
      </Section>
    </Shell>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card as="section" padding="lg" aria-labelledby={id} className="flex flex-col gap-4">
      <SectionHeading id={id}>{title}</SectionHeading>
      {children}
    </Card>
  );
}

function Deleted() {
  return (
    <Shell title="Your account is deleted">
      <Callout
        tone="success"
        title="You are signed out, and nothing is stored for you any more."
        actions={
          <ButtonLink href="/" variant="primary">
            Go to the lessons
          </ButtonLink>
        }
      >
        Your profile, practice, translations and recorded clips are gone. Takes from “Help train the sign model” are
        anonymous and stay. Signing in again starts a new, empty account.
      </Callout>
    </Shell>
  );
}
