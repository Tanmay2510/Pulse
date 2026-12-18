import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** A friendly placeholder for a page whose feature hasn't been built yet. */
export function ComingSoon({
  icon: Icon,
  title,
  feature,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  /** Which roadmap feature builds this page, e.g. "F6". Leave out for pages that aren't "coming". */
  feature?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col items-center px-4 py-12 text-center sm:py-20">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-accent/15 text-accent">
        <Icon size={30} aria-hidden />
      </div>
      <h1 className="mt-5 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
      {feature && (
        <span className="mt-3 rounded-full border border-border px-3 py-1 text-xs text-muted">Arrives in {feature}</span>
      )}
      <div className="mt-4 max-w-prose text-muted">{children}</div>
      {action && <div className="mt-6">{action}</div>}
    </section>
  );
}
