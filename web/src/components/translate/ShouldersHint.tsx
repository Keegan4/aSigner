import { Callout } from "@/components/ui/Callout";

/** Said while the translator sees a hand and no body: it then reads another sign in 37% of clips (HANDOFF.md, T2). */
export function ShouldersHint({ missing }: { missing: boolean }) {
  return (
    // Always there, and taking no room, as `Announced`: read out when there is a pause, and no alert.
    <div role="status" className="empty:-mt-6">
      {missing && (
        <Callout tone="warning">
          Your shoulders are not seen, and signs are often misread without them. Move back until they are in the picture.
        </Callout>
      )}
    </div>
  );
}
