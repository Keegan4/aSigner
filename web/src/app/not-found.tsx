import type { Metadata } from "next";

import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Shell } from "@/components/ui/Shell";

export const metadata: Metadata = { title: "Page not found" };

/** For an address that is no page. Next's own has no way on. */
export default function NotFound() {
  return (
    <Shell title="Page not found">
      <EmptyState
        title="There is no page at this address."
        actions={
          <ButtonLink href="/" variant="primary">
            Browse lessons
          </ButtonLink>
        }
      />
    </Shell>
  );
}
