import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { cn } from "../lib/cn";

const inputBase =
  "h-11 w-full rounded-lg border bg-surface px-3 text-base text-fg placeholder:text-muted/70 transition-colors sm:text-sm " +
  "focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  error?: string;
  hint?: string;
  /** Extra element inside the input box (e.g. the show-password button). */
  trailing?: ReactNode;
}

/** A labelled input with its error message connected for screen readers. */
export function TextField({ label, error, hint, trailing, className, ...input }: FieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? messageId : undefined}
          className={cn(inputBase, error ? "border-danger" : "border-border", trailing ? "pr-11" : undefined)}
          {...input}
        />
        {trailing && <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>}
      </div>
      {(error || hint) && (
        <p id={messageId} className={cn("text-xs", error ? "text-danger" : "text-muted")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** A password field with a show/hide button. */
export function PasswordField(props: Omit<FieldProps, "type" | "trailing">) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      type={visible ? "text" : "password"}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:text-fg"
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      }
    />
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-60"
    >
      {busy && <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" aria-hidden />}
      {children}
    </button>
  );
}

/** A message box for problems with the whole form (wrong password, too many attempts…). */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm text-danger">
      {children}
    </div>
  );
}
