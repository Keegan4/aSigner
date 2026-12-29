import type { Metadata } from "next";
import { Suspense } from "react";

import { AccountView } from "@/components/account/AccountView";

export const metadata: Metadata = { title: "Your account" };

// What the address says is read on the client, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense>
      <AccountView />
    </Suspense>
  );
}
