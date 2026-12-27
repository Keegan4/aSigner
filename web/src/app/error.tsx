"use client";

import { Shell } from "@/components/ui/Shell";
import { ServerUnreachable } from "@/components/ui/States";

/** In place of a page that broke, or whose code could not be loaded. The header still works. */
export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <Shell back="/" backLabel="Lessons" title="Something went wrong">
      <ServerUnreachable message="This page could not be shown." onRetry={retry} />
    </Shell>
  );
}
