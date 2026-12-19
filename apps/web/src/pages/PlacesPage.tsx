import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ChevronDown, MapPin, Plus, RefreshCw } from "lucide-react";
import { cn } from "../lib/cn";
import { useMediaQuery, useStoredBoolean } from "../lib/hooks";
import { usePlaceMutations, usePlaces } from "../places/api";
import { useAlertSummary } from "../alerts/api";
import { PlaceCard } from "../places/PlaceCard";
import { PlaceForm, type DraftPlace } from "../places/PlaceForm";
import { DEFAULT_PLACE, MAX_PLACES, type Place, type PlaceInput } from "../places/types";
import type { EarthGlobeHandle, GlobePlace } from "../earth/EarthGlobe";

// The 3D globe is big, so it's only downloaded when needed.
const EarthGlobe = lazy(() => import("../earth/EarthGlobe"));

type Editor = { mode: "add" } | { mode: "edit"; id: string } | null;

const NO_EVENTS: never[] = [];

const emptyDraft = (): DraftPlace => ({ ...DEFAULT_PLACE, categories: [...DEFAULT_PLACE.categories], name: "", lat: null, lon: null });
const toDraft = (place: Place): DraftPlace => ({
  name: place.name,
  label: place.label,
  lat: place.lat,
  lon: place.lon,
  radiusKm: place.radiusKm,
  minMagnitude: place.minMagnitude,
  categories: [...place.categories],
});

/** My Places: the places you watch, each with its own circle and rules. */
export function PlacesPage() {
  const places = usePlaces();
  const { create, update, remove } = usePlaceMutations();
  const list = places.data ?? [];
  const summary = useAlertSummary();

  const [editor, setEditor] = useState<Editor>(null);
  const [draft, setDraft] = useState<DraftPlace>(emptyDraft);
  const [picking, setPicking] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);

  const isWide = useMediaQuery("(min-width: 1024px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [mapOpen, setMapOpen] = useStoredBoolean("ep-places-map-open", true);
  const showMap = isWide || mapOpen || picking;
  const [lowPower] = useState(
    () => window.matchMedia("(max-width: 767px)").matches || (navigator.hardwareConcurrency ?? 8) <= 4,
  );
  const globeRef = useRef<EarthGlobeHandle>(null);
  const [globeReady, setGlobeReady] = useState(false);

  const full = list.length >= MAX_PLACES;

  const openAdd = (prefill?: Partial<DraftPlace>) => {
    setEditor({ mode: "add" });
    setDraft({ ...emptyDraft(), ...prefill });
    setPicking(false);
  };
  const openEdit = (place: Place) => {
    setEditor({ mode: "edit", id: place.id });
    setDraft(toDraft(place));
    setPicking(false);
    setFocusId(place.id);
  };
  const closeEditor = () => {
    setEditor(null);
    setPicking(false);
  };

  // "Watch this area" on Live Earth links here with ?lat=…&lon=…&name=… : open Add, filled in.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const lat = Number(searchParams.get("lat"));
    const lon = Number(searchParams.get("lon"));
    if (!searchParams.has("lat") || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    openAdd({ lat, lon, name: (searchParams.get("name") ?? "").slice(0, 60) });
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What the globe shows: every place, with the one being edited replaced by the live draft.
  const globePlaces = useMemo<GlobePlace[]>(() => {
    const shown: GlobePlace[] = list
      .filter((p) => !(editor?.mode === "edit" && editor.id === p.id))
      .map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, radiusKm: p.radiusKm, focused: p.id === focusId && !editor }));
    if (editor && draft.lat !== null && draft.lon !== null) {
      shown.push({ id: "draft", name: draft.name || "New place", lat: draft.lat, lon: draft.lon, radiusKm: draft.radiusKm, focused: true });
    }
    return shown;
  }, [list, editor, draft, focusId]);

  // Fly to the draft's spot when it changes (search pick or globe pick), not on every slider move.
  useEffect(() => {
    if (!globeReady || draft.lat === null || draft.lon === null || !editor) return;
    globeRef.current?.flyTo(draft.lat, draft.lon, altitudeFor(draft.radiusKm));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.lat, draft.lon, globeReady, editor?.mode]);

  // On load, look at the first place.
  const aimed = useRef(false);
  useEffect(() => {
    if (aimed.current || !globeReady || list.length === 0 || editor) return;
    aimed.current = true;
    globeRef.current?.flyTo(list[0]!.lat, list[0]!.lon, altitudeFor(list[0]!.radiusKm));
  }, [globeReady, list, editor]);

  const show = (place: Place) => {
    setFocusId(place.id);
    if (!showMap) setMapOpen(true);
    globeRef.current?.flyTo(place.lat, place.lon, altitudeFor(place.radiusKm));
  };

  const save = (input: PlaceInput) => {
    if (editor?.mode === "edit") update.mutate({ id: editor.id, patch: input });
    else create.mutate(input);
    closeEditor(); // optimistic: the card is already updated on screen
  };

  const form = editor && (
    <PlaceForm
      title={editor.mode === "add" ? "Add a place" : `Edit ${list.find((p) => editor.mode === "edit" && p.id === editor.id)?.name ?? "place"}`}
      value={draft}
      onChange={setDraft}
      picking={picking}
      onTogglePick={() => setPicking((p) => !p)}
      onSubmit={save}
      onCancel={closeEditor}
      submitLabel={editor.mode === "add" ? "Add place" : "Save changes"}
    />
  );

  const map = (
    <div className="relative h-full min-h-64 overflow-hidden rounded-xl border border-border bg-[radial-gradient(ellipse_at_center,#0b1630_0%,#03060d_70%)]">
      <div role="img" aria-label={`Globe showing your ${list.length} watched places`} className="absolute inset-0">
        <Suspense fallback={null}>
          <EarthGlobe
            ref={globeRef}
            events={NO_EVENTS}
            natural={NO_EVENTS}
            ripples={NO_EVENTS}
            highlight={null}
            places={globePlaces}
            lowPower={lowPower}
            reducedMotion={reducedMotion}
            holdStill={Boolean(editor) || focusId !== null}
            initialView={list[0] ? { lat: list[0].lat, lng: list[0].lon } : null}
            onPick={
              picking
                ? (lat, lon) => {
                    setDraft((d) => ({ ...d, lat: round(lat), lon: round(lon), name: d.name || "Pinned spot" }));
                    setPicking(false);
                  }
                : undefined
            }
            onPlaceClick={(id) => {
              const place = list.find((p) => p.id === id);
              if (place) show(place);
            }}
            onHover={() => {}}
            onSelect={() => {}}
            onReady={() => setGlobeReady(true)}
          />
        </Suspense>
      </div>
      {picking && (
        <p role="status" className="pointer-events-none absolute inset-x-3 top-3 rounded-lg bg-surface/90 px-3 py-2 text-center text-sm font-medium shadow backdrop-blur">
          Click anywhere on the globe to drop the pin
        </p>
      )}
    </div>
  );

  let body;
  if (places.isPending) {
    body = <CardsSkeleton />;
  } else if (places.isError) {
    body = (
      <div role="alert" className="rounded-xl border border-border p-6 text-center">
        <p className="font-medium">Couldn't load your places.</p>
        <p className="mt-1 text-sm text-muted">{places.error.message}</p>
        <button
          type="button"
          onClick={() => places.refetch()}
          className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
        >
          <RefreshCw size={16} aria-hidden /> Try again
        </button>
      </div>
    );
  } else if (list.length === 0 && !editor) {
    body = (
      <div className="rounded-xl border border-dashed border-border p-8 text-center">
        <MapPin size={28} className="mx-auto text-muted" aria-hidden />
        <p className="mt-2 font-medium">No places yet</p>
        <p className="mt-1 text-sm text-muted">Add your home, family or a trip, and choose how close an event must be to matter.</p>
        <button
          type="button"
          onClick={() => openAdd()}
          className="mt-4 inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-medium text-accent-fg hover:opacity-90"
        >
          <Plus size={16} aria-hidden /> Add your first place
        </button>
      </div>
    );
  } else {
    body = (
      <ul aria-label="Your places" className="space-y-3">
        {list.map((place) =>
          editor?.mode === "edit" && editor.id === place.id ? (
            <li key={place.id}>{form}</li>
          ) : (
            <li key={place.id}>
              <PlaceCard place={place} alerts24h={summary.data?.[place.id]?.last24h ?? 0} onShow={() => show(place)} onEdit={() => openEdit(place)} onDelete={() => remove.mutate(place)} />
            </li>
          ),
        )}
      </ul>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6 lg:h-full lg:flex-row lg:gap-6">
      <section aria-labelledby="places-title" className="flex min-w-0 flex-col gap-4 lg:w-[440px] lg:shrink-0 lg:overflow-y-auto lg:pb-6">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 id="places-title" className="text-xl font-semibold">
              My Places
            </h1>
            <p className="text-sm text-muted">
              {list.length} of {MAX_PLACES} places
            </p>
          </div>
          {!editor && list.length > 0 && (
            <button
              type="button"
              onClick={() => openAdd()}
              disabled={full}
              title={full ? `You can watch up to ${MAX_PLACES} places` : undefined}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90 disabled:opacity-50"
            >
              <Plus size={16} aria-hidden /> Add place
            </button>
          )}
        </header>

        {/* Phones: the globe preview can be folded away. */}
        {!isWide && (
          <div>
            <button
              type="button"
              aria-expanded={showMap}
              onClick={() => setMapOpen(!mapOpen)}
              disabled={picking}
              className="mb-2 inline-flex h-10 items-center gap-1.5 text-sm font-medium text-muted hover:text-fg"
            >
              <ChevronDown size={16} className={cn("transition-transform motion-reduce:transition-none", !showMap && "-rotate-90")} aria-hidden />
              {showMap ? "Hide globe" : "Show globe"}
            </button>
            {showMap && <div className="h-64 sm:h-80">{map}</div>}
          </div>
        )}

        {editor?.mode === "add" && form}
        {body}
        {list.length > 0 && (
          <p className="text-[11px] text-muted">
            Weather data by{" "}
            <a className="underline-offset-2 hover:underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo.com
            </a>{" "}
            (CC BY 4.0)
          </p>
        )}
      </section>

      {isWide && <div className="min-h-0 flex-1 lg:sticky lg:top-0 lg:pb-6">{map}</div>}
    </div>
  );
}

/** Camera distance that fits the circle: further out for bigger radii. */
function altitudeFor(radiusKm: number): number {
  return Math.min(2.6, Math.max(0.45, radiusKm / 900 + 0.35));
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;

function CardsSkeleton() {
  return (
    <ul aria-busy="true" aria-label="Loading your places" className="space-y-3">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="h-36 animate-pulse rounded-xl border border-border bg-surface-2/50 motion-reduce:animate-none" />
      ))}
    </ul>
  );
}
