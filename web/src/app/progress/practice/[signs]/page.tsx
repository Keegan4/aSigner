import type { Metadata } from "next";
import { Suspense } from "react";

import { PairPractice } from "@/components/progress/PairPractice";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock } from "@/components/ui/States";

export const metadata: Metadata = { title: "Two signs in turn" };

// The route's params are read on the client, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense
      fallback={
        <Shell back="/progress" backLabel="Your progress" title="In turn">
          <LoadingBlock lines={5} />
        </Shell>
      }
    >
      <PairPractice />
    </Suspense>
  );
}
