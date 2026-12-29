import { SentenceActions } from "@/components/translate/SentenceActions";
import type { Translation } from "@/lib/api";
import { shownText } from "@/lib/translation";

/**
 * The newest sentence right under the signs, where whoever is signed to can see it beside the
 * camera, and read out when it comes. Below the caution it was off every screen.
 */
export function LastSentence({
  sentence,
  user,
  onAway,
  onCorrected,
}: {
  sentence: Translation | undefined;
  user: number | null | undefined;
  onAway: (away: boolean) => void;
  onCorrected: (translation: Translation) => void;
}) {
  return (
    <div className={sentence ? "flex flex-col gap-3 border-t border-line pt-4" : "-mt-4"}>
      {sentence && <p className="-mb-3 text-sm font-medium text-muted">Last sentence</p>}
      {/* Always there, so that the first sentence is read out as well; a new element each time, so that the same words again are. */}
      <div aria-live="polite">
        {sentence && (
          <p key={sentence.id} className="text-2xl font-semibold wrap-anywhere">
            {shownText(sentence)}
          </p>
        )}
      </div>
      {sentence && user != null && (
        <div className="flex flex-wrap gap-3">
          <SentenceActions
            translation={sentence}
            user={user}
            size="md"
            variant="secondary"
            onAway={onAway}
            onCorrected={onCorrected}
          />
        </div>
      )}
    </div>
  );
}
