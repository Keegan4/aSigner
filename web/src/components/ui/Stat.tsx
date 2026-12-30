import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

// In rem, so that large text gets fewer columns rather than labels cut off. The first is for at most two.
const COLUMNS = {
  2: "grid-cols-[repeat(auto-fit,minmax(max(min(7rem,100%),calc(50%-0.75rem)),1fr))]",
  3: "grid-cols-[repeat(auto-fit,minmax(max(min(7rem,100%),calc(50%-0.75rem)),1fr))] sm:grid-cols-3",
  "3-tight": "grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]",
  4: "grid-cols-[repeat(auto-fit,minmax(max(min(7rem,100%),calc(50%-0.75rem)),1fr))] sm:grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))]",
} as const;

/** A row of figures: a description list, so each label stays tied to its value. */
export function StatGrid({
  columns = 3,
  children,
}: {
  columns?: keyof typeof COLUMNS;
  children: ReactNode;
}) {
  return <dl className={cn("grid gap-3", COLUMNS[columns])}>{children}</dl>;
}

const TONE = {
  neutral: "text-foreground",
  success: "text-success-fg",
  warning: "text-warning-fg",
  danger: "text-danger-fg",
} as const;

/** One figure in a StatGrid. */
export function Stat({
  label,
  value,
  icon,
  hint,
  tone = "neutral",
  size = "md",
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  tone?: keyof typeof TONE;
  size?: "sm" | "md";
  /** For example col-span-full to give a long value the whole row. */
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-card border border-line bg-surface p-3 shadow-card sm:p-4",
        className,
      )}
    >
      <dt className="flex items-center gap-1.5 text-xs font-medium text-muted sm:text-sm">
        {icon}
        {label}
      </dt>
      <dd
        className={cn(
          "mt-auto font-semibold tabular-nums", // on one line with its neighbours, whose labels may be longer
          size === "md" ? "text-xl sm:text-2xl" : "text-sm sm:text-base",
          TONE[tone],
        )}
      >
        {value}
      </dd>
      {hint && <dd className="text-xs text-muted">{hint}</dd>}
    </div>
  );
}
