import { cn } from "@/lib/cn";

const TONE = {
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  neutral: "bg-line-strong",
} as const;

/**
 * A horizontal bar for a value between 0 and `max`. `kind="meter"` for a
 * measurement (a score), `"progress"` for work towards a goal or finishing.
 * Needs a `label`; `valueText` is what a screen reader says for the value.
 */
export function Meter({
  value,
  max = 1,
  label,
  valueText,
  kind = "meter",
  tone = "accent",
  size = "md",
  className,
}: {
  value: number;
  max?: number;
  label: string;
  valueText?: string;
  kind?: "meter" | "progress";
  tone?: keyof typeof TONE;
  size?: "sm" | "md";
  className?: string;
}) {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div
      role={kind === "meter" ? "meter" : "progressbar"}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.max(0, Math.min(max, value))}
      aria-valuetext={valueText}
      className={cn(
        "w-full overflow-hidden rounded-full bg-sunken ring-1 ring-line ring-inset forced-colors:border",
        size === "md" ? "h-2" : "h-1.5",
        className,
      )}
    >
      <div
        // Moved and not made wider: a width that changes has the page laid out and painted for every frame of it, and
        // beside the translator, where bars move all the time, that took half of a slow phone's time.
        // Right out of it for none: at -100% its end can still be seen where the bar's edge falls between two pixels.
        className={cn("h-full rounded-full transition-transform duration-300 ease-standard", TONE[tone], "forced-colors:bg-[Highlight]")}
        style={{ transform: `translateX(${share > 0 ? (share - 1) * 100 : -110}%)` }}
      />
    </div>
  );
}
