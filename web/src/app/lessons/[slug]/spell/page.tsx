import type { Metadata } from "next";
import { Suspense } from "react";

import { SpellView } from "@/components/lessons/SpellView";
import { LessonFallback } from "@/components/ui/Shell";

export const metadata: Metadata = { title: "Spell a word" };

// The route's params are read on the client, so the page needs a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<LessonFallback state={{ status: "loading" }} />}>
      <SpellView />
    </Suspense>
  );
}
