import { memo } from "react";
import { Radio } from "lucide-react";
import { placeOf } from "./data";
import { activityTime } from "./data";
import { formatMagnitude, relativeTime } from "./format";
import { categoryStyle, eventColor, isQuake } from "./categories";
import type { ApiEvent } from "./types";

/** The 5 most recent events, as chips over the globe. New live arrivals slide in at the front. */
export const Ticker = memo(function Ticker({ events, onSelect }: { events: ApiEvent[]; onSelect(id: string): void }) {
  const latest = events.slice(0, 5);
  if (latest.length === 0) return null;
  return (
    <section aria-label="Latest events" className="flex min-w-0 items-center gap-2">
      <span className="hidden shrink-0 items-center gap-1 rounded-full bg-surface/80 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted backdrop-blur sm:inline-flex">
        <Radio size={12} aria-hidden /> Latest
      </span>
      <ol className="ep-no-scrollbar flex min-w-0 gap-2 overflow-x-auto">
        {latest.map((event) => (
          <li key={event.id} className="shrink-0">
            <button
              type="button"
              onClick={() => onSelect(event.id)}
              className="inline-flex h-8 max-w-64 items-center gap-1.5 whitespace-nowrap rounded-full border border-border/70 bg-surface/85 px-2.5 text-xs backdrop-blur hover:bg-surface"
            >
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: eventColor(event) }} aria-hidden />
              <span className="shrink-0 font-semibold">
                {isQuake(event) ? formatMagnitude(event.magnitude) : categoryStyle(event.category).label}
              </span>
              <span className="min-w-0 truncate text-muted">{placeOf(event)}</span>
              <span className="shrink-0 text-muted/80">· {relativeTime(new Date(activityTime(event)).toISOString())}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
});
