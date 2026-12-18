import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn";

/** A round, 40×40 icon-only button. Always give it an aria-label, since there's no visible text. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { "aria-label": string }
>(function IconButton({ className, type = "button", ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors",
        "hover:bg-surface-2 hover:text-fg disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
});
