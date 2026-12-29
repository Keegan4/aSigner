import type { ReactNode } from "react";

/** The heading of a page section. `eyebrow` is the small, uppercase variant used for dense panels. */
export function SectionHeading({
  variant = "title",
  description,
  actions,
  id,
  children,
}: {
  variant?: "title" | "eyebrow";
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id={id}
          className={
            variant === "eyebrow"
              ? "scroll-mt-6 text-xs font-semibold tracking-wider text-muted uppercase"
              : "scroll-mt-6 text-lg font-semibold tracking-tight text-foreground"
          }
        >
          {children}
        </h2>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
