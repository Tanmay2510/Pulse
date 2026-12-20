import { Suspense, lazy, useState } from "react";
import { Link } from "react-router";
import { BellRing, ChevronDown, LoaderCircle, Locate, MapPin, Pencil, Trash2 } from "lucide-react";
import { alertTitle, usePlaceAlerts } from "../alerts/api";
import { relativeTime } from "../earth/format";
import { cn } from "../lib/cn";
import { categoryStyle } from "../earth/categories";
import { formatLatLon } from "./geo";
import { isDraftId } from "./list";
import { LABELS, type Place } from "./types";
import { aqiLevel, useWeather, weatherLabel } from "./weather";

// Charting code is big, so it's only loaded when a card shows weather.
const WeatherCharts = lazy(() => import("./WeatherCharts"));

/** One watched place: what, where, how far, and its actions. */
export function PlaceCard({
  place,
  alerts24h,
  onEdit,
  onDelete,
  onShow,
}: {
  place: Place;
  /** How many alerts this place had in the last 24 hours (F7). */
  alerts24h: number;
  onEdit(): void;
  onDelete(): void;
  onShow(): void;
}) {
  const saving = isDraftId(place.id);
  const [showAlerts, setShowAlerts] = useState(false);
  const label = LABELS.find((l) => l.value === place.label)?.text ?? place.label;
  return (
    <article aria-labelledby={`place-${place.id}`} className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#22c55e] text-[#052e16]" aria-hidden>
          <MapPin size={20} strokeWidth={2.5} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`place-${place.id}`} className="truncate text-base font-semibold">
              {place.name}
            </h3>
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">{label}</span>
            {saving ? (
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">Saving…</span>
            ) : alerts24h > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                <BellRing size={12} aria-hidden /> {alerts24h} {alerts24h === 1 ? "alert" : "alerts"} in 24 h
              </span>
            ) : (
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                All quiet
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted">
            {formatLatLon(place.lat, place.lon)} · {place.radiusKm} km · quakes from M {place.minMagnitude.toFixed(1)}
          </p>
          <ul aria-label="Watching for" className="mt-2 flex flex-wrap gap-1.5">
            {place.categories.map((category) => {
              const { label: name, color, Icon } = categoryStyle(category);
              return (
                <li key={category} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs">
                  <span className="flex size-3.5 items-center justify-center rounded-full text-slate-950" style={{ backgroundColor: color }} aria-hidden>
                    <Icon size={9} strokeWidth={2.75} />
                  </span>
                  {name}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {!saving && <PlaceWeather placeId={place.id} />}
      {!saving && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={showAlerts}
            onClick={() => setShowAlerts((v) => !v)}
            className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-muted hover:text-fg"
          >
            <ChevronDown size={16} className={cn("transition-transform motion-reduce:transition-none", !showAlerts && "-rotate-90")} aria-hidden />
            Recent alerts
          </button>
          {showAlerts && <PlaceAlerts placeId={place.id} />}
        </div>
      )}
      <div className="mt-3 flex gap-2 border-t border-border pt-3">
        {saving ? (
          <span className="inline-flex h-10 items-center gap-2 text-sm text-muted">
            <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> Saving…
          </span>
        ) : (
          <>
            <CardButton onClick={onShow} icon={<Locate size={16} aria-hidden />} text="Show" label={`Show ${place.name} on the globe`} />
            <CardButton onClick={onEdit} icon={<Pencil size={16} aria-hidden />} text="Edit" label={`Edit ${place.name}`} />
            <CardButton onClick={onDelete} icon={<Trash2 size={16} aria-hidden />} text="Remove" label={`Remove ${place.name}`} danger />
          </>
        )}
      </div>
    </article>
  );
}

/** Current conditions + 48-hour sparklines (F8). */
function PlaceWeather({ placeId }: { placeId: string }) {
  const weather = useWeather(placeId);
  if (weather.isPending) return <div className="mt-3 h-20 animate-pulse rounded-lg bg-surface-2/60 motion-reduce:animate-none" aria-busy="true" aria-label="Loading weather" />;
  if (weather.isError) return <p className="mt-3 text-sm text-muted">Weather isn't available right now.</p>;
  const readings = weather.data;
  const now = readings.at(-1);
  if (!now) return <p className="mt-3 text-sm text-muted">The first weather reading arrives within a minute or two.</p>;
  const aqi = aqiLevel(now.usAqi);
  return (
    <section aria-label="Weather and air quality" className="mt-3 space-y-2">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-semibold">{now.temperatureC.toFixed(1)} °C</span>
        <span className="text-muted">{weatherLabel(now.weatherCode)}</span>
        <span className="text-muted">· gusts {Math.round(now.gustKmh)} km/h</span>
        {now.usAqi !== null && (
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">
            <span className="size-2 rounded-full" style={{ backgroundColor: aqi.color }} aria-hidden />
            AQI {Math.round(now.usAqi)} · {aqi.label}
          </span>
        )}
        <span className="text-xs text-muted/80">· {relativeTime(now.time)}</span>
      </p>
      <Suspense fallback={<div className="h-16 rounded-lg bg-surface-2/60" />}>
        <WeatherCharts readings={readings} />
      </Suspense>
    </section>
  );
}

/** The latest alerts for one place, each linking to the event on Live Earth. */
function PlaceAlerts({ placeId }: { placeId: string }) {
  const alerts = usePlaceAlerts(placeId, true);
  if (alerts.isPending) return <p className="py-2 text-sm text-muted" aria-busy="true">Loading…</p>;
  if (alerts.isError) return <p role="alert" className="py-2 text-sm text-danger">Couldn't load alerts.</p>;
  if (alerts.data.length === 0) return <p className="py-2 text-sm text-muted">No alerts yet. We'll tell you when something happens here.</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {alerts.data.map((alert) => (
        <li key={alert.id}>
          <div className="flex items-center gap-2 px-3 py-2 hover:bg-surface-2">
            <Link to={`/?event=${encodeURIComponent(alert.eventId)}`} className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{alertTitle(alert)}</span>
              <span className="block text-xs text-muted">
                {relativeTime(alert.createdAt)}
                {alert.reason === "nearby-on-add" && " · already nearby when you added it"}
              </span>
            </Link>
            {alert.briefingId && (
              <Link
                to={`/briefings?id=${encodeURIComponent(alert.briefingId)}`}
                className="inline-flex h-9 shrink-0 items-center rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-surface"
              >
                Briefing
              </Link>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function CardButton({ onClick, icon, text, label, danger }: { onClick(): void; icon: React.ReactNode; text: string; label: string; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-medium hover:bg-surface-2 sm:flex-none sm:px-3 ${danger ? "text-danger" : ""}`}
    >
      {icon} {text}
    </button>
  );
}
