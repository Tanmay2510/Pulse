import { memo, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { placeOf } from "./data";
import { activityTime } from "./data";
import { formatSize, relativeTime } from "./format";
import { EventBadge, categoryStyle, isQuake } from "./categories";
import type { ApiEvent } from "./types";

const PAGE = 150;

interface Props {
  events: ApiEvent[];
  /** Changes when the filters change, to go back to the first page of rows. */
  resetKey: string;
  highlightId: string | null;
  /** Scroll the highlighted row into view (when the highlight came from the globe). */
  followHighlight: boolean;
  newIds: Set<string>;
  onHover(id: string | null): void;
  onSelect(id: string): void;
}

/**
 * The accessible, non-3D way to browse events (quakes and natural events), latest activity first. Hovering or focusing a row
 * highlights it on the globe; clicking flies there and opens the details.
 */
/** memo: the list only re-renders when its events or highlight change (not on every timeline frame). */
export const EventList = memo(function EventList({ events, resetKey, highlightId, followHighlight, newIds, onHover, onSelect }: Props) {
  const [shown, setShown] = useState(PAGE);
  const rows = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => setShown(PAGE), [resetKey]);

  useEffect(() => {
    if (!followHighlight || !highlightId) return;
    rows.current.get(highlightId)?.scrollIntoView({ block: "nearest" });
  }, [highlightId, followHighlight]);

  const visible = events.slice(0, shown);
  return (
    <div>
      <ul aria-label="Events, latest first" className="divide-y divide-border">
        {visible.map((event) => (
          <li key={event.id}>
            <Row
              event={event}
              highlighted={event.id === highlightId}
              isNew={newIds.has(event.id)}
              buttonRef={(element) => {
                if (element) rows.current.set(event.id, element);
                else rows.current.delete(event.id);
              }}
              onHover={onHover}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
      {events.length > shown && (
        <div className="p-3">
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE)}
            className="h-10 w-full rounded-lg border border-border text-sm font-medium hover:bg-surface-2"
          >
            Show {Math.min(PAGE, events.length - shown)} more ({events.length - shown} left)
          </button>
        </div>
      )}
    </div>
  );
});

const Row = memo(function Row({
  event,
  highlighted,
  isNew,
  buttonRef,
  onHover,
  onSelect,
}: {
  event: ApiEvent;
  highlighted: boolean;
  isNew: boolean;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onHover(id: string | null): void;
  onSelect(id: string): void;
}) {
  const quake = isQuake(event);
  const depth = typeof event.details.depthKm === "number" ? `${Math.round(event.details.depthKm)} km deep` : null;
  // Natural events are ongoing: show when they were last updated, their size and their kind.
  const extra = quake ? depth : [formatSize(event), categoryStyle(event.category).label].filter(Boolean).join(" · ");
  const when = quake ? relativeTime(event.time) : `updated ${relativeTime(new Date(activityTime(event)).toISOString())}`;
  return (
    <button
      ref={buttonRef}
      type="button"
      onMouseEnter={() => onHover(event.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(event.id)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(event.id)}
      className={cn(
        "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors",
        highlighted ? "bg-accent/12" : "hover:bg-surface-2",
        isNew && "ep-flash",
      )}
    >
      <EventBadge event={event} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{placeOf(event)}</span>
        <span className="block text-xs text-muted">
          {when}
          {extra && ` · ${extra}`}
          {isNew && <span className="ml-1.5 rounded bg-accent/20 px-1 text-[10px] font-semibold text-accent">NEW</span>}
          {event.replay && (
            <span className="ml-1.5 rounded bg-violet-500/20 px-1 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
              REPLAY
            </span>
          )}
        </span>
      </span>
    </button>
  );
});
