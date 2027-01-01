import { Callout } from "@/components/ui/Callout";
import type { ModelInfo } from "@/lib/api";
import { testedKinds } from "@/lib/modelTests";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;

/**
 * Says how much the sign model was trained on, so a weak model is visibly weak
 * to the learner it is marking. What that means for them comes first.
 */
export function ModelNote({ model }: { model: ModelInfo | null }) {
  if (!model) return null;

  const facts: string[] = [];
  if (model.clips != null && model.signers != null) {
    facts.push(`trained on ${plural(model.clips, "clip")} from ${plural(model.signers, "signer")}`);
  }
  const kinds = testedKinds(model);
  if (kinds.length) {
    const each = kinds.map(({ kind, clips, top1 }) => `${percent(top1)} correct on ${plural(clips, "clip")} of ${kind}s`);
    facts.push(`${each.join(" and ")} kept aside to test it`);
  } else if (model.top1 != null && model.test_clips) {
    facts.push(`${percent(model.top1)} correct on ${plural(model.test_clips, "clip")} kept aside to test it`);
  }
  if (model.untested_signs) facts.push(`${plural(model.untested_signs, "sign")} never tested`);
  if (model.outside_clips) {
    facts.push(`${plural(model.outside_clips, "clip")} came from footage outside this app`);
  }
  if (model.pretrained) facts.push(`pretrained on ${model.pretrained}`);
  const summary = facts.length
    ? `Sign model: ${facts.join("; ")}.`
    : "This sign model does not say what it was trained on.";

  if (!model.limited) {
    return (
      <Callout tone="neutral">
        {summary}
      </Callout>
    );
  }
  return (
    <Callout tone="warning" role="note" title="The results are a rough guide">
      The sign model has not been trained and tested enough to rely on. Do not take them as a judgement of your signing.
      <span className="mt-1 block text-xs">{summary}</span>
    </Callout>
  );
}
