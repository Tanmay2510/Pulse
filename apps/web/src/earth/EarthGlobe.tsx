import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { createDayNightMaterial, loadTextures, updateSun } from "./dayNightMaterial";
import { escapeHtml, overviewAltitude, quakeAltitude, quakeColor, quakeRadius, rippleRadius } from "./style";
import { placeOf } from "./data";
import { formatMagnitude, relativeTime } from "./format";
import { latOf, lonOf, type ApiEvent } from "./types";

/**
 * The 3D Earth. Shows each quake as a coloured spike, ripples for new arrivals,
 * a marker on the highlighted quake, and real day/night lighting.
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
  events: ApiEvent[];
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
  const { events, ripples, highlight, lowPower, reducedMotion, holdStill, initialView, onHover, onSelect } = props;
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

  const highlightData = useMemo(() => (highlight ? [highlight] : []), [highlight]);
  const makeMarker = useCallback(() => {
    const element = document.createElement("div");
    element.className = "ep-marker";
    return element;
  }, []);

  const ringColor = useCallback((d: object) => {
    const color = quakeColor((d as Ripple).magnitude);
    return (t: number) => `${color}${Math.round((1 - t) * 255).toString(16).padStart(2, "0")}`;
  }, []);

  return (
    <div ref={containerRef} className="absolute inset-0">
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
          // A marker on the highlighted (hovered or selected) quake.
          htmlElementsData={highlightData}
          htmlLat={(d) => latOf(d as ApiEvent)}
          htmlLng={(d) => lonOf(d as ApiEvent)}
          htmlAltitude={(d) => quakeAltitude((d as ApiEvent).magnitude)}
          htmlElement={makeMarker}
          htmlElementVisibilityModifier={(element, isVisible) => {
            element.style.opacity = isVisible ? "1" : "0";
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
