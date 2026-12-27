import type { Metadata } from "next";
import { Suspense } from "react";

import { AccountView } from "@/components/account/AccountView";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock } from "@/components/ui/States";

export const metadata: Metadata = { title: "Your account" };

// What the address says is read on the client, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense
      fallback={
        <Shell title="Your account">
          <LoadingBlock lines={5} />
        </Shell>
      }
    >
      <AccountView />
    </Suspense>
  );
}
