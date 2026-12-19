import { useId, useState, type KeyboardEvent } from "react";
import { LoaderCircle, MapPin, Search } from "lucide-react";
import { cn } from "../lib/cn";
import { useGeocode } from "./api";
import type { GeocodeResult } from "./types";

/**
 * "Type a place, pick from the list." Searches 250 ms after you stop typing (debounced),
 * and works fully with the keyboard: ↑ ↓ to move, Enter to pick, Esc to close.
 */
export function GeocodeSearch({ onPick, autoFocus }: { onPick(result: GeocodeResult): void; autoFocus?: boolean }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const { data: results = [], isFetching, isError, error, debouncing } = useGeocode(query);
  const showList = open && query.trim().length >= 2;
  const busy = debouncing || isFetching;

  const pick = (result: GeocodeResult | undefined) => {
    if (!result) return;
    onPick(result);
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
      e.preventDefault(); // don't submit the form
      pick(results[active]);
    } else if (e.key === "Escape" && showList) {
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
      <input
        type="search"
        role="combobox"
        aria-label="Search for a city or place"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
        placeholder="Search a city, e.g. Tokyo"
        autoFocus={autoFocus}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
        className="h-11 w-full rounded-lg border border-border bg-surface pl-9 pr-9 text-base placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 sm:text-sm"
      />
      {busy && query.trim().length >= 2 && (
        <LoaderCircle size={16} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-muted motion-reduce:animate-none" aria-hidden />
      )}
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching places"
          aria-busy={busy}
          className="absolute inset-x-0 top-12 z-30 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl"
        >
          {isError ? (
            <li className="px-3 py-2 text-sm text-danger">{(error as Error).message}</li>
          ) : results.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">{busy ? "Searching…" : `No places match “${query.trim()}”.`}</li>
          ) : (
            results.map((result, i) => (
              <li
                key={`${result.lat},${result.lon},${i}`}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(result);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm", i === active && "bg-surface-2")}
              >
                <MapPin size={16} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{result.label}</span>
                {result.population ? (
                  <span className="shrink-0 text-xs text-muted">{compactNumber(result.population)} people</span>
                ) : null}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

const compactNumber = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);
