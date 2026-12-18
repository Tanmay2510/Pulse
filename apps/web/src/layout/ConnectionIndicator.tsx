import { cn } from "../lib/cn";
import { useLive, type LiveStatus } from "../live/LiveProvider";

const LOOK: Record<LiveStatus, { label: string; dot: string; hint: string }> = {
  connecting: { label: "Connecting", dot: "bg-warn", hint: "Opening the live connection…" },
  live: { label: "Live", dot: "bg-ok", hint: "Live updates are on" },
  reconnecting: { label: "Reconnecting", dot: "bg-warn animate-pulse motion-reduce:animate-none", hint: "Lost the live connection, trying again…" },
  offline: { label: "Offline", dot: "bg-muted", hint: "Your device is offline" },
};

/** Shows whether live updates are flowing. Always a text label, never colour alone. */
export function ConnectionIndicator() {
  const { status } = useLive();
  const look = LOOK[status];
  return (
    <div
      role="status"
      aria-live="polite"
      title={look.hint}
      className="flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs text-muted"
    >
      <span className={cn("size-2 rounded-full", look.dot)} aria-hidden />
      <span>{look.label}</span>
    </div>
  );
}
