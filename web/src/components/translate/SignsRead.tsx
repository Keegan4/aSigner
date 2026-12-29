import { GlossTokens } from "@/components/ui/Gloss";
import type { Translation } from "@/lib/api";

/** What the sign model read, named as that, so that nobody takes it for the sentence or a correction for it. */
export function SignsRead({ translation: { glosses, sentence, corrected } }: { translation: Translation }) {
  return (
    <div className="flex flex-col gap-2 text-sm text-muted">
      {corrected && <p className="break-words">Corrected by you. aSigner wrote: {sentence}</p>}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        Signs read: <GlossTokens glosses={glosses} size="sm" />
      </p>
    </div>
  );
}
