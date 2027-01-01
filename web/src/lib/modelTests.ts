import type { ModelInfo } from "@/lib/api";

/** The accuracy on letters and on words, each with the clips it was tested on. */
export type TestedKind = { kind: "letter" | "word"; clips: number; top1: number };

/**
 * One figure for all of them is nearly all letters, and hides how little the words were tested.
 * "No sign" is neither. Empty for a model that does not say how each sign did.
 */
export function testedKinds(model: Pick<ModelInfo, "signs">): TestedKind[] {
  return (["letter", "word"] as const).flatMap((kind) => {
    const tested = (model.signs ?? []).filter(
      (sign) =>
        sign.test_clips && sign.top1 != null && !sign.label.startsWith("_") && (sign.label.length === 1) === (kind === "letter"),
    );
    const clips = tested.reduce((sum, sign) => sum + sign.test_clips!, 0);
    const right = tested.reduce((sum, sign) => sum + sign.top1! * sign.test_clips!, 0);
    return clips ? [{ kind, clips, top1: right / clips }] : [];
  });
}
