import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { Slider } from "radix-ui";
import { Search } from "lucide-react";
import { cn } from "../lib/cn";
import { activityTime, placeOf, searchEvents, type Filters } from "./data";
import { formatMagnitude, relativeTime } from "./format";
import { CATEGORY_STYLE, categoryStyle, eventColor } from "./categories";
import type { ApiEvent, TimeWindow } from "./types";

const WINDOWS: Array<{ value: TimeWindow; label: string }> = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

/**
 * Category filter chips (F5): multi-select toggle buttons, one per kind of event on the globe,
 * with how many there are. Pressed = shown.
 */
export function CategoryChips({
  counts,
  hidden,
  onToggle,
}: {
  counts: Record<string, number>;
  hidden: string[];
  onToggle(category: string): void;
}) {
  // Earthquakes first, then the others in the style table's order; only kinds we actually have
  // (plus any that are switched off, so they can be switched back on).
  const order = Object.keys(CATEGORY_STYLE);
  const categories = Object.keys({ earthquakes: 0, ...counts, ...Object.fromEntries(hidden.map((h) => [h, 0])) }).sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99),
  );
  return (
    <div role="group" aria-label="Show event types" className="ep-no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
      {categories.map((category) => {
        const { label, color, Icon } = categoryStyle(category);
        const shown = !hidden.includes(category);
        return (
          <button
            key={category}
            type="button"
            aria-pressed={shown}
            onClick={() => onToggle(category)}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors",
              shown ? "border-transparent bg-surface-2 text-fg" : "border-dashed border-border text-muted line-through",
            )}
          >
            <span
              className={cn("flex size-4 items-center justify-center rounded-full text-slate-950", !shown && "opacity-40")}
              style={{ backgroundColor: color }}
              aria-hidden
            >
              <Icon size={10} strokeWidth={2.5} />
            </span>
            {label}
            <span className="text-muted">{(counts[category] ?? 0).toLocaleString()}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Time window + minimum magnitude (both for quakes). Changing them filters instantly (no reload). */
export function FilterControls({ filters, onChange }: { filters: Filters; onChange(next: Filters): void }) {
  const sliderLabel = useId();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div role="radiogroup" aria-label="Quake time window" className="inline-flex rounded-lg border border-border p-0.5">
        {WINDOWS.map((option) => {
          const active = filters.window === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange({ ...filters, window: option.value })}
              className={cn(
                "h-8 min-w-11 rounded-md px-2.5 text-sm font-medium transition-colors",
                active ? "bg-accent text-accent-fg" : "text-muted hover:text-fg",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div className="flex min-w-44 flex-1 items-center gap-3">
        <span id={sliderLabel} className="shrink-0 text-xs text-muted">
          {filters.minMagnitude > 0 ? `Quakes M${filters.minMagnitude.toFixed(1)}+` : "All quake sizes"}
        </span>
        <Slider.Root
          aria-labelledby={sliderLabel}
          className="relative flex h-6 flex-1 touch-none select-none items-center"
          min={0}
          max={7}
          step={0.5}
          value={[filters.minMagnitude]}
          onValueChange={([value]) => onChange({ ...filters, minMagnitude: value ?? 0 })}
        >
          <Slider.Track className="relative h-1.5 grow rounded-full bg-surface-2">
            <Slider.Range className="absolute h-full rounded-full bg-accent" />
          </Slider.Track>
          <Slider.Thumb
            aria-label="Minimum quake magnitude"
            className="block size-6 rounded-full border-2 border-accent bg-surface shadow focus-visible:ring-2 focus-visible:ring-accent/40"
          />
        </Slider.Root>
      </div>
    </div>
  );
}

/** Search the events currently shown, by place or name, and fly to one. Keyboard: ↑ ↓ Enter Esc. */
export function QuakeSearch({ events, onPick }: { events: ApiEvent[]; onPick(id: string): void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = useMemo(() => searchEvents(events, query), [events, query]);

  const pick = (event: ApiEvent | undefined) => {
    if (!event) return;
    onPick(event.id);
    setQuery("");
    setOpen(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(results[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const showList = open && query.trim().length >= 2;
  return (
    <div className="relative">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
      <input
        type="search"
        role="combobox"
        aria-label="Search events by place or name"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        placeholder="Search places, e.g. Japan"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        className="h-10 w-full rounded-lg border border-border bg-surface pl-9 pr-3 text-base placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 sm:text-sm"
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching events"
          className="absolute inset-x-0 top-11 z-30 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">Nothing matches “{query.trim()}”.</li>
          ) : (
            results.map((event, i) => (
              <li
                key={event.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(event);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm",
                  i === active && "bg-surface-2",
                )}
              >
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: eventColor(event) }} aria-hidden />
                <span className="shrink-0 font-semibold">
                  {event.category === "earthquakes" ? formatMagnitude(event.magnitude) : categoryStyle(event.category).label}
                </span>
                <span className="min-w-0 flex-1 truncate">{placeOf(event)}</span>
                <span className="shrink-0 text-xs text-muted">{relativeTime(new Date(activityTime(event)).toISOString())}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
