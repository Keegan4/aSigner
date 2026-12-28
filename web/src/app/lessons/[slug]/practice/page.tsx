import type { Metadata } from "next";
import { Suspense } from "react";

import { PracticeView } from "@/components/practice/PracticeView";
import { LessonFallback } from "@/components/ui/Shell";
import { lessonAhead } from "@/lib/lessonsAhead";

export const metadata: Metadata = { title: "Practise" };

// The route's params are read on the client, so the page needs a Suspense boundary.
export default function Page({ params }: PageProps<"/lessons/[slug]/practice">) {
  return (
    <Suspense fallback={<LessonFallback state={{ status: "loading" }} />}>
      <PracticeView ahead={lessonAhead(params)} />
    </Suspense>
  );
}
