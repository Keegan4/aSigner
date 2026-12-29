import { memo } from "react";

import { Card } from "@/components/ui/Card";
import { GlossTokens } from "@/components/ui/Gloss";
import { SignsRead } from "@/components/translate/SignsRead";
import type { Translation } from "@/lib/api";
import { MOST_SHOWN, type PendingSentence } from "@/lib/pendingSentences";
import { shownText } from "@/lib/translation";

/**
 * Finished sentences, newest first, under those the server is still writing.
 * Memoised, as the page renders with every prediction, five times a second, and
 * there are up to MOST_SHOWN of them.
 */
export const SentenceList = memo(function SentenceList({
  pending,
  sentences,
}: {
  pending: PendingSentence[];
  sentences: Translation[];
}) {
  return (
    <>
      {pending.length > 0 && (
        <ul aria-label="Being written" className="flex flex-col gap-3">
          {pending.map((p) => (
            <Card as="li" key={p.key} padding="sm" tone="sunken" className="flex flex-col gap-2 sm:px-4">
              <p className="flex items-center gap-2 text-sm font-medium text-muted">
                {p.lost ? (
                  "The connection dropped before this sentence arrived. Look for it in past translations."
                ) : (
                  <>
                    <span aria-hidden className="spinner size-4" />
                    Writing…
                  </>
                )}
              </p>
              <GlossTokens glosses={p.glosses} size="sm" />
            </Card>
          ))}
        </ul>
      )}
      {sentences.length === 0 && pending.length === 0 && (
        <p className="text-sm text-muted">Finished sentences appear here and are saved.</p>
      )}
      {/* Not announced here: LastSentence does that. The margin takes back the gap above. */}
      <ul aria-label="Written" className="flex flex-col gap-3 empty:-mt-3">
        {sentences.map((s) => (
          <Card as="li" key={s.id} padding="sm" className="flex flex-col gap-2 sm:px-4">
            <p className="text-lg font-medium text-foreground">{shownText(s)}</p>
            <SignsRead translation={s} />
          </Card>
        ))}
      </ul>
      {sentences.length === MOST_SHOWN && (
        <p className="text-sm text-muted">
          Only the last {MOST_SHOWN} sentences are shown here. All of them are in past translations.
        </p>
      )}
    </>
  );
});
