import { createElement, forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { categoryStyle, isQuake } from "./categories";
import { createDayNightMaterial, loadTextures, updateSun } from "./dayNightMaterial";
import { escapeHtml, overviewAltitude, quakeAltitude, quakeColor, quakeRadius, rippleRadius } from "./style";
import { placeOf } from "./data";
import { formatMagnitude, formatSize, relativeTime } from "./format";
import { latOf, lonOf, type ApiEvent } from "./types";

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
  const naturalMarkers = useMemo(() => natural.map((event) => ({ kind: "natural" as const, event })), [natural]);
  const htmlData = useMemo<HtmlDatum[]>(
    () => (highlight ? [...naturalMarkers, { kind: "highlight", event: highlight }] : naturalMarkers),
    [naturalMarkers, highlight],
  );
  const makeHtmlElement = useCallback((d: object) => {
    const datum = d as HtmlDatum;
    const element = document.createElement("div");
    if (datum.kind === "highlight") {
      element.className = "ep-marker";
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

  // Storm paths: oldest → newest position, fading in towards the latest.
  const paths = useMemo(() => natural.filter((e) => (e.track?.coordinates.length ?? 0) >= 2), [natural]);
  const pathColor = useCallback((d: object) => {
    const color = categoryStyle((d as ApiEvent).category).color;
    return ["rgba(255,255,255,0.45)", color]; // fades in from white (older) to the category colour (newest)
  }, []);

  const ringColor = useCallback((d: object) => {
    const color = quakeColor((d as Ripple).magnitude);
    return (t: number) => `${color}${Math.round((1 - t) * 255).toString(16).padStart(2, "0")}`;
  }, []);

  return (
    // `isolate` keeps everything the globe draws (markers get their own z-index) below panels and sheets.
    <div ref={containerRef} className="absolute inset-0 isolate">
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
          pointLat={(d) => latOf(d as ApiEvent)}
          pointLng={(d) => lonOf(d as ApiEvent)}
          pointAltitude={(d) => quakeAltitude((d as ApiEvent).magnitude)}
          pointRadius={(d) => quakeRadius((d as ApiEvent).magnitude)}
          pointColor={(d) => quakeColor((d as ApiEvent).magnitude)}
          pointResolution={lowPower ? 5 : 10}
          // Merging into one mesh is faster but stops hover/click on single quakes, so only for huge lists.
          pointsMerge={events.length > 4000}
          pointsTransitionDuration={reducedMotion ? 0 : 300}
          pointLabel={pointLabel}
          onPointHover={(d) => onHover(d ? (d as ApiEvent).id : null)}
          onPointClick={(d) => onSelect((d as ApiEvent).id)}
          // Ripples for brand-new quakes.
          ringsData={reducedMotion ? [] : ripples}
          ringLat={(d) => (d as Ripple).lat}
          ringLng={(d) => (d as Ripple).lng}
          ringColor={ringColor}
          ringMaxRadius={(d) => rippleRadius((d as Ripple).magnitude)}
          ringPropagationSpeed={(d) => rippleRadius((d as Ripple).magnitude) / 1.2}
          ringRepeatPeriod={700}
          // Storm paths (F5).
          pathsData={paths}
          pathPoints={(d) => (d as ApiEvent).track!.coordinates}
          pathPointLat={(p) => (p as [number, number])[1]}
          pathPointLng={(p) => (p as [number, number])[0]}
          pathPointAlt={0.006}
          pathColor={pathColor}
          pathStroke={lowPower ? null : 3}
          pathTransitionDuration={reducedMotion ? 0 : 600}
          pathLabel={(d) => `<div class="ep-tip"><strong>${escapeHtml((d as ApiEvent).title)}</strong><br><span>path · ${(d as ApiEvent).track!.coordinates.length} positions</span></div>`}
          onPathClick={(d) => onSelect((d as ApiEvent).id)}
          // Natural-event markers (F5) and the ring on the highlighted (hovered or selected) event.
          htmlElementsData={htmlData}
          htmlLat={(d) => latOf((d as HtmlDatum).event)}
          htmlLng={(d) => lonOf((d as HtmlDatum).event)}
          htmlAltitude={(d) => markerAltitude((d as HtmlDatum).event)}
          htmlElement={makeHtmlElement}
          htmlTransitionDuration={0}
          htmlElementVisibilityModifier={(element, isVisible) => {
            element.style.opacity = isVisible ? "1" : "0";
            // A marker behind the Earth must not catch clicks meant for the front.
            element.style.pointerEvents = isVisible ? "" : "none";
          }}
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

export default EarthGlobe;

type HtmlDatum = { kind: "natural" | "highlight"; event: ApiEvent };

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
