import type { Metadata } from "next";
import { Suspense } from "react";

import { LiveTranslator } from "@/components/translate/LiveTranslator";
import { LoadingBlock } from "@/components/ui/States";
import { Shell } from "@/components/ui/Shell";
import { sessionAhead } from "@/lib/lessonsAhead";

export const metadata: Metadata = { title: "Translate" };

// Who has a session is known only for each visit, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense
      fallback={
        <Shell back="/" backLabel="Lessons" title="Translate">
          <LoadingBlock lines={5} />
        </Shell>
      }
    >
      <LiveTranslator session={sessionAhead()} />
    </Suspense>
  );
}
