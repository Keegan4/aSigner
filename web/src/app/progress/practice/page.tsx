import type { Metadata } from "next";

import { ExtraPractice } from "@/components/progress/ExtraPractice";

export const metadata: Metadata = { title: "Extra practice" };

export default function Page() {
  return <ExtraPractice />;
}
