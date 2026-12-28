import type { Metadata } from "next";
import { Suspense } from "react";

import { LessonView } from "@/components/lessons/LessonView";
import { LessonFallback } from "@/components/ui/Shell";
import { lessonAhead } from "@/lib/lessonsAhead";

export const metadata: Metadata = { title: "Lesson" };

// The route's params are read on the client, so the page needs a Suspense boundary.
export default function Page({ params }: PageProps<"/lessons/[slug]">) {
  return (
    <Suspense fallback={<LessonFallback state={{ status: "loading" }} />}>
      <LessonView ahead={lessonAhead(params)} />
    </Suspense>
  );
}
