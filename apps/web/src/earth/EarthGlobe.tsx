import { createElement, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { MapPin } from "lucide-react";
import { categoryStyle, isQuake } from "./categories";
import { createDayNightMaterial, loadTextures, updateSun } from "./dayNightMaterial";
import { escapeHtml, overviewAltitude, quakeAltitude, quakeColor, quakeRadius, rippleRadius } from "./style";
import { placeOf } from "./data";
import { formatMagnitude, formatSize, relativeTime } from "./format";
import { latOf, lonOf, type ApiEvent } from "./types";
import { geodesicCircle } from "../places/geo";
import { PLACE_COLOR } from "../places/types";

/**
 * The 3D Earth. Shows each quake as a coloured spike, ripples for new arrivals,
 * natural events (F5) as icon markers with storm paths, a marker on the highlighted event,
 * and real day/night lighting.
 * Loaded lazily (only when the Live Earth page opens) because 3D code is big.
 */

export interface Ripple {
  key: string;
  lat: number;
  lng: number;
  magnitude?: number;
}

/** A watched place drawn on the globe: a pin and a translucent circle (F6). */
export interface GlobePlace {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusKm: number;
  /** Drawn brighter (e.g. the place being edited). */
  focused?: boolean;
}

/** A live alert drawn as an arc from the event to the place it's near (F7). */
export interface AlertArc {
  key: string;
  from: { lat: number; lon: number };
  to: { lat: number; lon: number };
}

export interface EarthGlobeHandle {
  /** Zoom in on a point (e.g. a selected quake). */
  flyTo(lat: number, lng: number, altitude?: number): void;
  /** Turn towards a point, far enough away to see the whole globe on this screen. */
  showOverview(lat: number, lng: number): void;
}

interface Props {
  /** Earthquakes (drawn as spikes). */
  events: ApiEvent[];
  /** Open natural events (drawn as icon markers; storms also get their path). */
  natural: ApiEvent[];
  ripples: Ripple[];
  highlight: ApiEvent | null;
  lowPower: boolean;
  reducedMotion: boolean;
  /** Stop auto-rotating (e.g. while details are open). */
  holdStill: boolean;
  initialView: { lat: number; lng: number } | null;
  /** Share of the globe's box covered from the bottom (e.g. by the phone bottom sheet), 0–1.
   *  The globe is shifted up so its centre sits in the part you can still see. */
  coveredFromBottom?: number;
  /** Watched places: pins with radius circles (F6). */
  places?: GlobePlace[];
  /** Fresh alerts: arcs from each event to its place (F7). */
  arcs?: AlertArc[];
  /** "Pick on globe": clicking the Earth reports the spot (and shows a crosshair cursor). */
  onPick?(lat: number, lon: number): void;
  onPlaceClick?(id: string): void;
  onHover(id: string | null): void;
  onSelect(id: string): void;
  onReady?(): void;
}

const RESUME_ROTATION_AFTER_MS = 10_000;

const EarthGlobe = forwardRef<EarthGlobeHandle, Props>(function EarthGlobe(props, ref) {
  const { events, natural, ripples, highlight, lowPower, reducedMotion, holdStill, initialView, onHover, onSelect } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [texturesReady, setTexturesReady] = useState(false);
  const interactingRef = useRef(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // --- Fit the canvas to its box (and follow resizes / phone rotation) ---------------------
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setSize({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // --- Day/night material: load photos, then move the Sun every minute ----------------------
  const material = useMemo(() => createDayNightMaterial(), []);
  useEffect(() => {
    let cancelled = false;
    loadTextures(material, {
      dayUrl: lowPower ? "/textures/earth-day.jpg" : "/textures/earth-blue-marble.jpg",
      nightUrl: "/textures/earth-night.jpg",
      bumpUrl: lowPower ? null : "/textures/earth-topology.png",
      maxTextureWidth: lowPower ? 2048 : 4096,
    })
      .then(() => !cancelled && setTexturesReady(true))
      .catch(() => !cancelled && setTexturesReady(true)); // show the globe anyway
    const timer = setInterval(() => updateSun(material), 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [material, lowPower]);
  useEffect(() => () => material.dispose(), [material]);

  // --- Camera: auto-rotate, pausing while the user touches the globe -----------------------
  const applyRotation = useCallback(() => {
    const controls = globeRef.current?.controls();
    if (!controls) return;
    controls.autoRotate = !reducedMotion && !holdStill && !interactingRef.current;
  }, [reducedMotion, holdStill]);

  useEffect(applyRotation, [applyRotation]);

  const handleGlobeReady = useCallback(() => {
    const globe = globeRef.current;
    if (!globe) return;
    const controls = globe.controls();
    controls.autoRotateSpeed = 0.35;
    controls.enableDamping = true;
    controls.minDistance = 125; // the globe's radius is 100
    controls.maxDistance = 700;
    controls.addEventListener("start", () => {
      interactingRef.current = true;
      clearTimeout(resumeTimer.current);
      controls.autoRotate = false;
    });
    controls.addEventListener("end", () => {
      clearTimeout(resumeTimer.current);
      resumeTimer.current = setTimeout(() => {
        interactingRef.current = false;
        applyRotation();
      }, RESUME_ROTATION_AFTER_MS);
    });
    globe.pointOfView(
      {
        lat: initialView?.lat ?? 20,
        lng: initialView?.lng ?? 0,
        altitude: overviewAltitude(sizeRef.current.width, sizeRef.current.height),
      },
      0,
    );
    applyRotation();
    props.onReady?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => clearTimeout(resumeTimer.current), []);

  useImperativeHandle(
    ref,
    () => ({
      flyTo(lat, lng, altitude = 1.7) {
        globeRef.current?.pointOfView({ lat, lng, altitude }, reducedMotion ? 0 : 1000);
      },
      showOverview(lat, lng) {
        const altitude = overviewAltitude(sizeRef.current.width, sizeRef.current.height);
        globeRef.current?.pointOfView({ lat, lng, altitude }, reducedMotion ? 0 : 1500);
      },
    }),
    [reducedMotion],
  );

  // --- Layers --------------------------------------------------------------------------------
  const pointLabel = useCallback((d: object) => {
    const e = d as ApiEvent;
    const replay = e.replay ? " · replay" : "";
    return `<div class="ep-tip"><strong>${escapeHtml(formatMagnitude(e.magnitude))}</strong> ${escapeHtml(placeOf(e))}<br><span>${escapeHtml(relativeTime(e.time) + replay)}</span></div>`;
  }, []);

  // HTML markers: one per natural event, plus the highlight ring on the hovered/selected event.
  // (The globe has a single HTML-marker layer, so both kinds share it.)
  const onHoverRef = useRef(onHover);
  const onSelectRef = useRef(onSelect);
  onHoverRef.current = onHover;
  onSelectRef.current = onSelect;
  const places = props.places;
  const onPlaceClickRef = useRef(props.onPlaceClick);
  onPlaceClickRef.current = props.onPlaceClick;
  const naturalMarkers = useMemo(() => natural.map((event) => ({ kind: "natural" as const, event })), [natural]);
  const placePins = useMemo(() => (places ?? []).map((place) => ({ kind: "place" as const, place })), [places]);
  const htmlData = useMemo<HtmlDatum[]>(
    () => [...naturalMarkers, ...placePins, ...(highlight ? [{ kind: "highlight" as const, event: highlight }] : [])],
    [naturalMarkers, placePins, highlight],
  );
  const makeHtmlElement = useCallback((d: object) => {
    const datum = d as HtmlDatum;
    const element = document.createElement("div");
    if (datum.kind === "highlight") {
      element.className = "ep-marker";
      return element;
    }
    if (datum.kind === "place") {
      const { place } = datum;
      element.className = place.focused ? "ep-pin ep-pin-focused" : "ep-pin";
      element.innerHTML = pinSvg();
      element.title = `${place.name} · watching ${place.radiusKm} km around`;
      element.addEventListener("click", (e) => {
        e.stopPropagation();
        onPlaceClickRef.current?.(place.id);
      });
      return element;
    }
    const { event } = datum;
    const style = categoryStyle(event.category);
    element.className = "ep-cat";
    element.style.backgroundColor = style.color;
    element.innerHTML = iconSvg(event.category);
    const size = formatSize(event);
    element.title = `${event.title}${size ? ` · ${size}` : ""} · ${style.label}`;
    element.addEventListener("mouseenter", () => onHoverRef.current(event.id));
    element.addEventListener("mouseleave", () => onHoverRef.current(null));
    element.addEventListener("click", (e) => {
      e.stopPropagation();
      onSelectRef.current(event.id);
    });
    return element;
  }, []);

  // Place circles (F6): "every point exactly N km from the place", drawn as a translucent cap.
  const circles = useMemo(
    () =>
      (places ?? []).map((place) => ({
        id: place.id,
        focused: Boolean(place.focused),
        geometry: { type: "Polygon", coordinates: [geodesicCircle(place, place.radiusKm)] },
      })),
    [places],
  );
  const onPickRef = useRef(props.onPick);
  onPickRef.current = props.onPick;
  const picking = Boolean(props.onPick);

  // Storm paths: oldest → newest position, fading in towards the latest.
  const paths = useMemo(() => natural.filter((e) => (e.track?.coordinates.length ?? 0) >= 2), [natural]);
  const pathColor = useCallback((d: object) => {
    const color = categoryStyle((d as ApiEvent).category).color;
    return ["rgba(255,255,255,0.45)", color]; // fades in from white (older) to the category colour (newest)
  }, []);

  // Steady handlers: a NEW function on every render makes the globe redo all its points (F12 lesson).
  const onPointHover = useCallback((d: object | null) => onHover(d ? (d as ApiEvent).id : null), [onHover]);
  const onPointClick = useCallback((d: object) => onSelect((d as ApiEvent).id), [onSelect]);

  const ringColor = useCallback((d: object) => {
    const color = quakeColor((d as Ripple).magnitude);
    return (t: number) => `${color}${Math.round((1 - t) * 255).toString(16).padStart(2, "0")}`;
  }, []);

  return (
    // `isolate` keeps everything the globe draws (markers get their own z-index) below panels and sheets.
    <div ref={containerRef} className={`absolute inset-0 isolate${picking ? " cursor-crosshair" : ""}`}>
      {size.width > 0 && (
        <Globe
          ref={globeRef}
          width={size.width}
          height={size.height}
          rendererConfig={{ antialias: !lowPower, alpha: true, powerPreference: lowPower ? "low-power" : "high-performance" }}
          backgroundColor="rgba(0,0,0,0)"
          // Shift the globe up when a sheet covers the bottom. Tuned in the browser on a 375×812, 2× screen:
          // dividing by the pixel ratio keeps the selected quake clearly above a half-height sheet.
          globeOffset={[
            0,
            -Math.round(
              (size.height * Math.min(Math.max(props.coveredFromBottom ?? 0, 0), 0.9)) / 2 / (window.devicePixelRatio || 1),
            ),
          ]}
          backgroundImageUrl={lowPower ? null : "/textures/night-sky.png"}
          globeMaterial={material}
          showAtmosphere={!lowPower}
          atmosphereColor="#60a5fa"
          atmosphereAltitude={0.16}
          animateIn={!reducedMotion}
          onGlobeReady={handleGlobeReady}
          // Quakes: a spike per quake, coloured and sized by magnitude.
          pointsData={events}
          pointLat={A.pointLat}
          pointLng={A.pointLng}
          pointAltitude={A.pointAltitude}
          pointRadius={A.pointRadius}
          pointColor={A.pointColor}
          pointResolution={lowPower ? 5 : 10}
          // Merging into one mesh is faster but stops hover/click on single quakes, so only for huge lists.
          pointsMerge={events.length > 4000}
          pointsTransitionDuration={reducedMotion ? 0 : 300}
          pointLabel={pointLabel}
          onPointHover={onPointHover}
          onPointClick={onPointClick}
          // Ripples for brand-new quakes.
          ringsData={reducedMotion ? [] : ripples}
          ringLat={A.ringLat}
          ringLng={A.ringLng}
          ringColor={ringColor}
          ringMaxRadius={A.ringMaxRadius}
          ringPropagationSpeed={A.ringSpeed}
          ringRepeatPeriod={700}
          // Storm paths (F5).
          pathsData={paths}
          pathPoints={A.pathPoints}
          pathPointLat={A.pathPointLat}
          pathPointLng={A.pathPointLng}
          pathPointAlt={0.006}
          pathColor={pathColor}
          pathStroke={lowPower ? null : 3}
          pathTransitionDuration={reducedMotion ? 0 : 600}
          pathLabel={A.pathLabel}
          onPathClick={onPointClick}
          // Natural-event markers (F5) and the ring on the highlighted (hovered or selected) event.
          // Watched places (F6): translucent radius circles. Redrawn instantly while the radius slider moves.
          polygonsData={circles}
          polygonGeoJsonGeometry={A.polygonGeometry}
          polygonCapColor={A.polygonCapColor}
          polygonSideColor={A.polygonSideColor}
          polygonStrokeColor={A.polygonStrokeColor}
          polygonAltitude={A.polygonAltitude}
          polygonsTransitionDuration={0}
          onPolygonClick={(_d, _e, coords) => onPickRef.current?.(coords.lat, coords.lng)}
          onGlobeClick={(coords) => onPickRef.current?.(coords.lat, coords.lng)}
          // Alert arcs (F7): a dashed line running from the event to your place.
          arcsData={props.arcs ?? NO_ARCS}
          arcStartLat={A.arcStartLat}
          arcStartLng={A.arcStartLng}
          arcEndLat={A.arcEndLat}
          arcEndLng={A.arcEndLng}
          arcColor={A.arcColor}
          arcStroke={1.2}
          arcAltitudeAutoScale={0.6}
          arcDashLength={reducedMotion ? 1 : 0.35}
          arcDashGap={reducedMotion ? 0 : 0.15}
          arcDashAnimateTime={reducedMotion ? 0 : 1600}
          arcsTransitionDuration={0}
          htmlElementsData={htmlData}
          htmlLat={A.htmlLat}
          htmlLng={A.htmlLng}
          htmlAltitude={A.htmlAltitude}
          htmlElement={makeHtmlElement}
          htmlTransitionDuration={0}
          htmlElementVisibilityModifier={A.htmlVisibility}
        />
      )}
      {/* Soft glowing placeholder until the Earth photos have loaded. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-700 motion-reduce:transition-none ${texturesReady ? "opacity-0" : "opacity-100"}`}
      >
        <div className="ep-sphere size-48 rounded-full sm:size-64" />
      </div>
    </div>
  );
});

// memo: skip re-rendering when nothing it's given has changed (F12: the timeline updates the page 60×/s).

/**
 * How the globe reads each item (position, size, colour…). Defined ONCE, outside the component:
 * react-globe.gl recalculates (and re-animates) every point whenever one of these functions is a
 * new object, which inline arrow functions are on every render. (Found while making the F12
 * timeline smooth.)
 */
const A = {
  pointLat: (d: object) => latOf(d as ApiEvent),
  pointLng: (d: object) => lonOf(d as ApiEvent),
  pointAltitude: (d: object) => quakeAltitude((d as ApiEvent).magnitude),
  pointRadius: (d: object) => quakeRadius((d as ApiEvent).magnitude),
  pointColor: (d: object) => quakeColor((d as ApiEvent).magnitude),
  ringLat: (d: object) => (d as Ripple).lat,
  ringLng: (d: object) => (d as Ripple).lng,
  ringMaxRadius: (d: object) => rippleRadius((d as Ripple).magnitude),
  ringSpeed: (d: object) => rippleRadius((d as Ripple).magnitude) / 1.2,
  pathPoints: (d: object) => (d as ApiEvent).track!.coordinates,
  pathPointLat: (p: unknown) => (p as [number, number])[1],
  pathPointLng: (p: unknown) => (p as [number, number])[0],
  pathLabel: (d: object) => `<div class="ep-tip"><strong>${escapeHtml((d as ApiEvent).title)}</strong><br><span>path · ${(d as ApiEvent).track!.coordinates.length} positions</span></div>`,
  polygonGeometry: (d: object) => (d as Circle).geometry as never,
  polygonCapColor: (d: object) => ((d as Circle).focused ? "rgba(34,197,94,0.30)" : "rgba(34,197,94,0.14)"),
  polygonSideColor: () => "rgba(0,0,0,0)",
  polygonStrokeColor: () => PLACE_COLOR,
  polygonAltitude: (d: object) => ((d as Circle).focused ? 0.007 : 0.005),
  arcStartLat: (d: object) => (d as AlertArc).from.lat,
  arcStartLng: (d: object) => (d as AlertArc).from.lon,
  arcEndLat: (d: object) => (d as AlertArc).to.lat,
  arcEndLng: (d: object) => (d as AlertArc).to.lon,
  arcColor: () => ["#f43f5e", "#fb7185"],
  htmlLat: (d: object) => datumLat(d as HtmlDatum),
  htmlLng: (d: object) => datumLon(d as HtmlDatum),
  htmlAltitude: (d: object) => datumAltitude(d as HtmlDatum),
  htmlVisibility: (element: HTMLElement, isVisible: boolean) => {
    element.style.opacity = isVisible ? "1" : "0";
    // A marker behind the Earth must not catch clicks meant for the front.
    element.style.pointerEvents = isVisible ? "" : "none";
  },
};

export default memo(EarthGlobe);

const NO_ARCS: AlertArc[] = [];

type HtmlDatum = { kind: "natural" | "highlight"; event: ApiEvent } | { kind: "place"; place: GlobePlace };
type Circle = { id: string; focused: boolean; geometry: { type: string; coordinates: unknown } };

const datumLat = (d: HtmlDatum) => (d.kind === "place" ? d.place.lat : latOf(d.event));
const datumLon = (d: HtmlDatum) => (d.kind === "place" ? d.place.lon : lonOf(d.event));
const datumAltitude = (d: HtmlDatum) => (d.kind === "place" ? 0.012 : markerAltitude(d.event));

let pinMarkup: string | undefined;
function pinSvg(): string {
  pinMarkup ??= renderToStaticMarkup(createElement(MapPin, { size: 16, strokeWidth: 2.5, "aria-hidden": true }));
  return pinMarkup;
}

/** Quake rings sit on top of the spike; natural-event markers sit just above the surface. */
function markerAltitude(event: ApiEvent): number {
  return isQuake(event) ? quakeAltitude(event.magnitude) : 0.01;
}

/** Each category's icon as an SVG string, made once and reused. */
const svgCache = new Map<string, string>();
function iconSvg(category: string): string {
  let svg = svgCache.get(category);
  if (!svg) {
    svg = renderToStaticMarkup(createElement(categoryStyle(category).Icon, { size: 14, strokeWidth: 2.25, "aria-hidden": true }));
    svgCache.set(category, svg);
  }
  return svg;
}
