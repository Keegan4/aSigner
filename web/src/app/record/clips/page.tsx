import type { Metadata } from "next";

import { ClipsView } from "@/components/record/ClipsView";

export const metadata: Metadata = { title: "Your recorded clips" };

export default function Page() {
  return <ClipsView />;
}
