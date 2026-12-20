import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { usePlaces } from "../places/api";
import { parseAtParam } from "../chat/links";
import { Timeline } from "../earth/Timeline";
import { advance, countUpTo, crossed, dayRange, type TimelineRange } from "../earth/playback";
import { CATEGORY_STYLE } from "../earth/categories";
import { List, RefreshCw, X } from "lucide-react";
import { useMediaQuery } from "../lib/hooks";
import { storage } from "../lib/storage";
import { IconButton } from "../components/IconButton";
import { BottomSheet, type Snap } from "../earth/BottomSheet";
import { CategoryChips, FilterControls, QuakeSearch } from "../earth/Controls";
import { EventDetails } from "../earth/EventDetails";
import { EventList } from "../earth/EventList";
import { Ticker } from "../earth/Ticker";
import { biggest, combineEvents, countByCategory, filterEvents, filterNatural, type Filters } from "../earth/data";
import { useEarthEvents, useEvent } from "../earth/useQuakes";
import { latOf, lonOf, type ApiEvent } from "../earth/types";
import type { AlertArc, EarthGlobeHandle, Ripple } from "../earth/EarthGlobe";
import type { Alert } from "../alerts/api";
import { useLiveEvent } from "../live/LiveProvider";

// The 3D code is big, so it's only downloaded when this page opens.
const EarthGlobe = lazy(() => import("../earth/EarthGlobe"));

const FILTERS_KEY = "ep-earth-filters";
const DEFAULT_FILTERS: Filters = { window: "24h", minMagnitude: 0, hidden: [] };

function loadFilters(): Filters {
  try {
    const saved = JSON.parse(storage.get(FILTERS_KEY) ?? "null") as Partial<Filters> | null;
    return {
      window: saved?.window === "1h" || saved?.window === "7d" ? saved.window : "24h",
      minMagnitude: typeof saved?.minMagnitude === "number" ? Math.min(Math.max(saved.minMagnitude, 0), 7) : 0,
      hidden: Array.isArray(saved?.hidden) ? saved.hidden.filter((c): c is string => typeof c === "string").slice(0, 30) : [],
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

const WINDOW_LABEL = { "1h": "last hour", "24h": "last 24 hours", "7d": "last 7 days" } as const;

export function LiveEarthPage() {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const isPhone = !useMediaQuery("(min-width: 768px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Phones and small computers get lighter graphics (decided once, so textures don't reload on rotate).
  const [lowPower] = useState(
    () => window.matchMedia("(max-width: 767px)").matches || (navigator.hardwareConcurrency ?? 8) <= 4,
  );

  const [filters, setFiltersState] = useState<Filters>(loadFilters);
  const setFilters = (next: Filters) => {
    setFiltersState(next);
    storage.set(FILTERS_KEY, JSON.stringify(next));
  };

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("event");
  // F12: a bar on the Stats page opens "only this kind" (?category=wildfires&window=7d).
  useEffect(() => {
    const only = searchParams.get("category");
    if (!only) return;
    const range = searchParams.get("window");
    setFilters({
      ...filters,
      ...(range === "1h" || range === "24h" || range === "7d" ? { window: range } : {}),
      hidden: Object.keys(CATEGORY_STYLE).filter((c) => c !== only),
    });
    setSearchParams(
      (p) => {
        p.delete("category");
        p.delete("window");
        return p;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // F11: chat links fly the globe to a point (?at=lat,lon) or to one of your places (?place=id).
  const atParam = searchParams.get("at");
  const placeParam = searchParams.get("place");
  const [hover, setHover] = useState<{ id: string | null; fromGlobe: boolean }>({ id: null, fromGlobe: false });
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [newIds, setNewIds] = useState<Set<string>>(() => new Set());
  const [panelOpen, setPanelOpen] = useState(false); // tablet slide-over
  const [snap, setSnap] = useState<Snap>("peek"); // phone bottom sheet
  const [now, setNow] = useState(() => Date.now());
  const globeRef = useRef<EarthGlobeHandle>(null);
  const [globeReady, setGlobeReady] = useState(false);

  // Re-check the time window every minute, so "last hour" quietly drops older quakes.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // --- Live arrivals: a ripple on the globe (quakes) and a "NEW" tag in the list ------------
  const onArrival = useCallback(
    (event: ApiEvent) => {
      setNow(Date.now());
      const key = `${event.id}:${Date.now()}`;
      if (!reducedMotion && event.category === "earthquakes") {
        setRipples((current) => [...current, { key, lat: latOf(event), lng: lonOf(event), magnitude: event.magnitude }]);
        setTimeout(() => setRipples((current) => current.filter((r) => r.key !== key)), 2500);
      }
      setNewIds((current) => new Set(current).add(event.id));
      setTimeout(
        () =>
          setNewIds((current) => {
            const next = new Set(current);
            next.delete(event.id);
            return next;
          }),
        60_000,
      );
    },
    [reducedMotion],
  );

  const { quakes: query, natural: naturalQuery } = useEarthEvents(onArrival);
  // Logged in? Show your watched places as green pins with their circles (F6).
  const { state: auth } = useAuth();
  const navigate = useNavigate();
  const myPlaces = usePlaces(auth.status === "authenticated");
  // A fresh alert draws an arc from the event to your place for 30 seconds (F7).
  const [arcs, setArcs] = useState<AlertArc[]>([]);
  const placesRef = useRef(myPlaces.data);
  placesRef.current = myPlaces.data;
  const onAlert = useCallback((alert: Alert) => {
    const place = placesRef.current?.find((p) => p.id === alert.placeId);
    if (!place || !alert.event?.location) return;
    const key = `${alert.id}`;
    setArcs((current) => [...current.filter((a) => a.key !== key), { key, from: alert.event.location, to: { lat: place.lat, lon: place.lon } }]);
    setTimeout(() => setArcs((current) => current.filter((a) => a.key !== key)), 30_000);
  }, []);
  useLiveEvent<Alert>("alert:created", onAlert);
  const placePins = useMemo(
    () =>
      auth.status === "authenticated"
        ? (myPlaces.data ?? []).map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, radiusKm: p.radiusKm }))
        : [],
    [auth.status, myPlaces.data],
  );
  const quakes = useMemo(() => (query.data?.events ?? []).filter((e) => e.category === "earthquakes"), [query.data]);
  const natural = useMemo(() => naturalQuery.data?.events ?? [], [naturalQuery.data]);
  // --- F12: the 24-hour timeline. While it's open, the globe shows the day up to the playhead ---
  const [timeline, setTimeline] = useState<{ range: TimelineRange; playhead: number; playing: boolean } | null>(null);
  const liveQuakes = useMemo(() => filterEvents(quakes, filters, now), [quakes, filters, now]);
  const liveNatural = useMemo(() => filterNatural(natural, filters.hidden, now), [natural, filters.hidden, now]);
  // The day's quakes, oldest first. The playhead moves 60 times a second, but the SHOWN events only
  // change when a quake "happens": so we rebuild them when the count changes, not every frame.
  const dayQuakes = useMemo(
    () => (timeline ? filterEvents(quakes, { ...filters, window: "24h" }, timeline.range.end).sort((a, b) => Date.parse(a.time) - Date.parse(b.time)) : []),
    [quakes, filters, timeline?.range.end], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const naturalByStart = useMemo(() => [...liveNatural].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)), [liveNatural]);
  const quakesShown = timeline ? countUpTo(dayQuakes, timeline.playhead) : -1;
  const naturalShown = timeline ? countUpTo(naturalByStart, timeline.playhead) : -1;
  const visibleQuakes = useMemo(() => (quakesShown >= 0 ? dayQuakes.slice(0, quakesShown) : liveQuakes), [quakesShown, dayQuakes, liveQuakes]);
  const visibleNatural = useMemo(() => (naturalShown >= 0 ? naturalByStart.slice(0, naturalShown) : liveNatural), [naturalShown, naturalByStart, liveNatural]);

  // Playing: the playhead moves every animation frame (in a ref, so it's free), but the page is only
  // re-drawn about 12 times a second. Re-drawing the whole page 60 times a second made the globe
  // stutter (15 fps instead of ~50); the globe animates by itself in between.
  const playing = timeline?.playing ?? false;
  useEffect(() => {
    if (!playing || !timeline) return;
    let frame = 0;
    let last = performance.now();
    let lastRender = 0;
    let playhead = timeline.playhead;
    const tick = (t: number) => {
      const next = advance(playhead, t - last, timeline.range);
      last = t;
      playhead = next.playhead;
      if (next.done || t - lastRender >= 80) {
        lastRender = t;
        setTimeline((tl) => (tl ? { ...tl, playhead, playing: !next.done } : tl));
      }
      if (!next.done) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // Restart only when play/pause flips (seeking pauses playback, so the ref copy is never stale).
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps

  // As each quake "happens" during playback, it ripples (not with reduced motion; at most 30 at once).
  const lastPlayhead = useRef<number | null>(null);
  useEffect(() => {
    const prev = lastPlayhead.current;
    lastPlayhead.current = timeline?.playhead ?? null;
    if (!timeline?.playing || prev === null || reducedMotion) return;
    const fresh = crossed(dayQuakes, prev, timeline.playhead);
    if (!fresh.length) return;
    const stamp = Date.now();
    const added = fresh.map((e) => ({ key: `tl:${e.id}:${stamp}`, lat: latOf(e), lng: lonOf(e), magnitude: e.magnitude }));
    setRipples((current) => [...current, ...added].slice(-30));
    setTimeout(() => setRipples((current) => current.filter((r) => !r.key.startsWith("tl:") || !added.some((a) => a.key === r.key))), 2500);
  }, [timeline?.playhead]); // eslint-disable-line react-hooks/exhaustive-deps

  const openTimeline = () => {
    const range = dayRange(Date.now());
    setTimeline({ range, playhead: range.start, playing: true });
  };
  const timelineControl = (className: string) => (
    <Timeline
      className={className}
      range={timeline?.range ?? null}
      playhead={timeline?.playhead ?? null}
      playing={playing}
      shown={visibleQuakes.length}
      onOpen={openTimeline}
      onSeek={(at) => setTimeline((tl) => (tl ? { ...tl, playhead: at, playing: false } : tl))}
      onTogglePlay={() =>
        setTimeline((tl) => (tl ? { ...tl, playing: !tl.playing, playhead: !tl.playing && tl.playhead >= tl.range.end ? tl.range.start : tl.playhead } : tl))
      }
      onClose={() => setTimeline(null)}
    />
  );
  const visible = useMemo(() => combineEvents(visibleQuakes, visibleNatural), [visibleQuakes, visibleNatural]);
  // Chip counts ignore the chips themselves, so a switched-off kind still shows how many there are.
  const counts = useMemo(
    () => countByCategory([...filterEvents(quakes, { ...filters, hidden: [] }, now), ...filterNatural(natural, [], now)]),
    [quakes, natural, filters, now],
  );
  const toggleCategory = (category: string) =>
    setFilters({
      ...filters,
      hidden: filters.hidden.includes(category) ? filters.hidden.filter((c) => c !== category) : [...filters.hidden, category],
    });

  // --- Selection lives in the URL (?event=usgs:…), so a link can open an event directly -----
  const known = quakes.find((e) => e.id === selectedId) ?? natural.find((e) => e.id === selectedId);
  const fetched = useEvent(selectedId, known);
  const selected: ApiEvent | null = known ?? fetched.data ?? null;
  const hovered = hover.id ? visible.find((e) => e.id === hover.id) ?? null : null;

  const select = useCallback(
    (id: string) => {
      setSearchParams(
        (params) => {
          params.set("event", id);
          return params;
        },
        { replace: true },
      );
      setPanelOpen(true);
      // On phones, show the details at half height so the globe stays visible as it flies there.
      setSnap("half");
    },
    [setSearchParams],
  );
  const clearSelection = useCallback(() => {
    setSearchParams(
      (params) => {
        params.delete("event");
        return params;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  // Opening a link to a quake (?event=…) on a phone shows its details at half height.
  useEffect(() => {
    if (selectedId) setSnap((current) => (current === "peek" ? "half" : current));
  }, [selectedId]);

  // Fly to the selected quake whenever the selection changes.
  useEffect(() => {
    if (selected && globeReady) globeRef.current?.flyTo(latOf(selected), lonOf(selected));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, globeReady]);

  // F11: a chat link to a point or a place. Fly there (closer in for a single point).
  useEffect(() => {
    if (!globeReady) return;
    const at = parseAtParam(atParam);
    if (at) {
      globeRef.current?.flyTo(at.lat, at.lon, 1.2);
      return;
    }
    const place = placeParam ? myPlaces.data?.find((p) => p.id === placeParam) : undefined;
    if (place) globeRef.current?.flyTo(place.lat, place.lon, 1.2);
  }, [atParam, placeParam, globeReady, myPlaces.data]);

  // On first load, turn the globe towards the biggest quake of the last day.
  const aimed = useRef(false);
  useEffect(() => {
    if (aimed.current || !globeReady || selectedId || atParam || placeParam || quakes.length === 0) return;
    aimed.current = true;
    const target = biggest(filterEvents(quakes, { window: "24h", minMagnitude: 0, hidden: [] }));
    if (target) globeRef.current?.showOverview(Math.max(-35, Math.min(35, latOf(target))), lonOf(target));
  }, [globeReady, quakes, selectedId]);

  // Esc closes the details (or the tablet panel).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectedId) clearSelection();
      else setPanelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, clearSelection]);

  // Steady functions (same object every render), so the memoised globe doesn't redraw for nothing.
  const openPlaces = useCallback(() => navigate("/places"), [navigate]);
  const onGlobeReady = useCallback(() => setGlobeReady(true), []);
  const onListHover = useCallback((id: string | null) => setHover({ id, fromGlobe: false }), []);
  const onGlobeHover = useCallback((id: string | null) => setHover({ id, fromGlobe: true }), []);

  // --- Panel contents (shared by desktop, tablet and phone layouts) ------------------------
  const summary = `${visibleQuakes.length.toLocaleString()} quakes (${WINDOW_LABEL[filters.window]}) · ${visibleNatural.length.toLocaleString()} natural`;
  const header = (
    <div className="space-y-3 border-b border-border p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h1 className="text-base font-semibold">Live events</h1>
        <p className="text-right text-sm text-muted" aria-live="polite">
          {summary}
        </p>
      </div>
      <QuakeSearch events={visible} onPick={select} />
      <CategoryChips counts={counts} hidden={filters.hidden} onToggle={toggleCategory} />
      <FilterControls filters={filters} onChange={setFilters} />
      {naturalQuery.isError && (
        <p role="status" className="text-xs text-muted">
          Natural events couldn't load right now.{" "}
          <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => naturalQuery.refetch()}>
            Try again
          </button>
        </p>
      )}
    </div>
  );

  let body: ReactNode;
  if (selected) {
    body = <EventDetails event={selected} onBack={clearSelection} />;
  } else if (query.isPending) {
    body = <ListSkeleton />;
  } else if (query.isError) {
    body = (
      <div role="alert" className="p-6 text-center">
        <p className="font-medium">Couldn't load events.</p>
        <p className="mt-1 text-sm text-muted">{query.error.message}</p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
        >
          <RefreshCw size={16} aria-hidden /> Try again
        </button>
      </div>
    );
  } else if (visible.length === 0) {
    body = (
      <div className="p-6 text-center">
        <p className="font-medium">Nothing matches these filters.</p>
        <p className="mt-1 text-sm text-muted">Try turning more event types on, a longer time window or a smaller minimum size.</p>
        <button
          type="button"
          onClick={() => setFilters(DEFAULT_FILTERS)}
          className="mt-4 inline-flex h-10 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
        >
          Reset filters
        </button>
      </div>
    );
  } else {
    body = (
      <EventList
        events={visible}
        resetKey={`${filters.window}:${filters.minMagnitude}:${filters.hidden.join(",")}`}
        highlightId={hover.id}
        followHighlight={hover.fromGlobe}
        newIds={newIds}
        onHover={onListHover}
        onSelect={select}
      />
    );
  }

  const globe = (
    <div
      role="img"
      aria-label={`3D globe showing ${visibleQuakes.length} earthquakes from the ${WINDOW_LABEL[filters.window]} and ${visibleNatural.length} open natural events. Use the list to browse them.`}
      className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,#0b1630_0%,#03060d_70%)]"
    >
      <Suspense fallback={<GlobePlaceholder />}>
        <EarthGlobe
          ref={globeRef}
          events={visibleQuakes}
          natural={visibleNatural}
          places={placePins}
          arcs={arcs}
          onPlaceClick={openPlaces}
          ripples={ripples}
          highlight={hovered ?? selected}
          lowPower={lowPower}
          reducedMotion={reducedMotion}
          holdStill={Boolean(selected)}
          initialView={null}
          coveredFromBottom={isPhone ? (snap === "peek" ? 0.12 : snap === "half" ? 0.5 : 0.9) : 0}
          onHover={onGlobeHover}
          onSelect={select}
          onReady={onGlobeReady}
        />
      </Suspense>
    </div>
  );

  const attribution = (
    <p className="text-[11px] text-slate-400">
      Quakes:{" "}
      <a className="underline-offset-2 hover:underline" href="https://earthquake.usgs.gov/" target="_blank" rel="noreferrer">
        USGS
      </a>{" "}
      · Natural events:{" "}
      <a className="underline-offset-2 hover:underline" href="https://eonet.gsfc.nasa.gov/" target="_blank" rel="noreferrer">
        NASA EONET
      </a>{" "}
      · Imagery: NASA Blue Marble · Globe: react-globe.gl
    </p>
  );

  // --- Phone: globe + bottom sheet ----------------------------------------------------------
  if (isPhone) {
    return (
      <div className="absolute inset-x-0 top-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] overflow-hidden">
        {globe}
        <div className="pointer-events-none absolute inset-x-0 top-0 space-y-2 p-3">
          <div className="pointer-events-auto">
            <Ticker events={visible} onSelect={select} />
          </div>
          <div className="pointer-events-auto flex justify-end">{timelineControl(timeline ? "w-full" : "")}</div>
        </div>
        <BottomSheet
          label="Event list"
          snap={snap}
          onSnapChange={setSnap}
          peek={
            <p className="text-center text-sm">
              <span className="font-semibold">{visibleQuakes.length.toLocaleString()} quakes</span>{" "}
              <span className="text-muted">({WINDOW_LABEL[filters.window]})</span>
              <span className="font-semibold"> · {visibleNatural.length.toLocaleString()} natural</span>
            </p>
          }
        >
          {!selected && header}
          {body}
          <div className="border-t border-border p-4">{attribution}</div>
        </BottomSheet>
      </div>
    );
  }

  // --- Tablet and desktop -------------------------------------------------------------------
  const panel = (
    <aside
      aria-label="Event list"
      className="flex h-full w-[380px] max-w-full shrink-0 flex-col border-l border-border bg-surface"
    >
      {!isDesktop && (
        <div className="flex items-center justify-end border-b border-border p-1">
          <IconButton aria-label="Close panel" onClick={() => setPanelOpen(false)}>
            <X size={18} aria-hidden />
          </IconButton>
        </div>
      )}
      {!selected && header}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{body}</div>
    </aside>
  );

  return (
    <div className="absolute inset-0 flex overflow-hidden">
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {globe}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-3">
          <div className="pointer-events-auto min-w-0 flex-1">
            <Ticker events={visible} onSelect={select} />
          </div>
          {!isDesktop && !panelOpen && (
            <button
              type="button"
              onClick={() => setPanelOpen(true)}
              className="pointer-events-auto inline-flex h-9 shrink-0 items-center gap-2 rounded-full bg-surface/90 px-3 text-sm font-medium shadow backdrop-blur hover:bg-surface"
            >
              <List size={16} aria-hidden /> List ({visible.length})
            </button>
          )}
        </div>
        <div className="pointer-events-none absolute inset-x-3 bottom-8 flex justify-center">
          <div className="pointer-events-auto w-full max-w-xl">{timelineControl(timeline ? "w-full" : "mx-auto flex w-fit")}</div>
        </div>
        <div className="pointer-events-auto absolute bottom-2 left-3">{attribution}</div>
      </div>
      {isDesktop ? panel : panelOpen && <div className="absolute inset-y-0 right-0 z-20 shadow-2xl">{panel}</div>}
    </div>
  );
}

function GlobePlaceholder() {
  return (
    <div className="absolute inset-0 flex items-center justify-center" aria-hidden>
      <div className="ep-sphere size-48 rounded-full sm:size-64" />
    </div>
  );
}

function ListSkeleton() {
  return (
    <ul aria-busy="true" aria-label="Loading events" className="divide-y divide-border">
      {Array.from({ length: 8 }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3">
          <span className="h-8 w-12 animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none" />
          <span className="flex-1 space-y-1.5">
            <span className="block h-3.5 w-3/4 animate-pulse rounded bg-surface-2 motion-reduce:animate-none" />
            <span className="block h-3 w-1/3 animate-pulse rounded bg-surface-2 motion-reduce:animate-none" />
          </span>
        </li>
      ))}
    </ul>
  );
}
