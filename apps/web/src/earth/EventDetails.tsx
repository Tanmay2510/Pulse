import { Link } from "react-router";
import { ArrowLeft, ExternalLink, MapPin, Waves } from "lucide-react";
import { cn } from "../lib/cn";
import { placeOf } from "./data";
import { formatCoords, formatMagnitude, localTime, relativeTime } from "./format";
import { SEVERITY_STYLE, quakeColor } from "./style";
import { latOf, lonOf, type ApiEvent } from "./types";

/** Everything we know about one quake. */
export function EventDetails({ event, onBack }: { event: ApiEvent; onBack(): void }) {
  const severity = SEVERITY_STYLE[event.severity] ?? SEVERITY_STYLE.info!;
  const depth = typeof event.details.depthKm === "number" ? event.details.depthKm : null;
  const revised = event.revisions.length > 1;
  const lat = latOf(event);
  const lon = lonOf(event);

  return (
    <article aria-labelledby="event-title" className="p-4">
      <button
        type="button"
        onClick={onBack}
        className="-ml-2 mb-3 inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:bg-surface-2 hover:text-fg"
      >
        <ArrowLeft size={16} aria-hidden /> All quakes
      </button>

      <div className="flex items-start gap-3">
        <span
          className="flex h-12 w-14 shrink-0 items-center justify-center rounded-lg text-lg font-bold text-slate-950"
          style={{ backgroundColor: quakeColor(event.magnitude) }}
        >
          {formatMagnitude(event.magnitude).replace("M ", "")}
        </span>
        <div className="min-w-0">
          <h2 id="event-title" className="text-lg font-semibold leading-snug">
            {placeOf(event)}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", severity.className)}>
              {severity.label}
            </span>
            {event.details.tsunami && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                <Waves size={12} aria-hidden /> Tsunami flag
              </span>
            )}
            {event.replay && (
              <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">
                Replay
              </span>
            )}
          </div>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <Fact label="Magnitude" value={`${formatMagnitude(event.magnitude)}${event.magnitudeUnit ? ` (${event.magnitudeUnit})` : ""}`} />
        <Fact label="Depth" value={depth === null ? "Unknown" : `${depth.toFixed(1)} km`} />
        <Fact label="When" value={relativeTime(event.time)} sub={localTime(event.time)} />
        {event.replay && (
          <Fact label="Originally happened" value={localTime(event.replay.originalTime)} sub={`Replay: ${event.replay.scenario}`} />
        )}
        <Fact label="Where" value={formatCoords(lon, lat)} />
        {event.details.alert && <Fact label="USGS impact alert" value={String(event.details.alert)} />}
        {typeof event.details.felt === "number" && <Fact label="Felt reports" value={String(event.details.felt)} />}
        <Fact label="Review" value={event.details.reviewStatus === "reviewed" ? "Reviewed by a seismologist" : "Automatic (may change)"} />
      </dl>

      {revised && (
        <section className="mt-5">
          <h3 className="text-sm font-medium">Revision history</h3>
          <ol className="mt-2 space-y-1 text-sm text-muted">
            {event.revisions.map((revision, i) => (
              <li key={`${revision.at}-${i}`}>
                {formatMagnitude(revision.magnitude)} · {localTime(revision.at)}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <Link
          to={`/places?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&name=${encodeURIComponent(placeOf(event))}`}
          className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
        >
          <MapPin size={16} aria-hidden /> Watch this area
        </Link>
        {event.url && (
          <a
            href={event.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
          >
            USGS page <ExternalLink size={14} aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
    </article>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words font-medium first-letter:uppercase">{value}</dd>
      {sub && <dd className="text-xs text-muted">{sub}</dd>}
    </div>
  );
}
