import type { Metadata } from "next";

import { ReviewView } from "@/components/review/ReviewView";

export const metadata: Metadata = { title: "Review" };

export default function Page() {
  return <ReviewView />;
}
