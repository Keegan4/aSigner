import type { Metadata } from "next";
import { Suspense } from "react";

import { LearnView } from "@/components/lessons/LearnView";
import { LessonFallback } from "@/components/ui/Shell";

export const metadata: Metadata = { title: "Learn" };

// The route's params are read on the client, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<LessonFallback state={{ status: "loading" }} />}>
      <LearnView />
    </Suspense>
  );
}
