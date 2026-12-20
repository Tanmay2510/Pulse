import { Link } from "react-router";
import { ArrowLeft, ExternalLink, FileText, MapPin, Waves } from "lucide-react";
import { cn } from "../lib/cn";
import { placeOf } from "./data";
import { formatCoords, formatMagnitude, formatSize, localTime, relativeTime } from "./format";
import { SEVERITY_STYLE } from "./style";
import { EventBadge, categoryStyle, isQuake } from "./categories";
import { useAuth } from "../auth/AuthProvider";
import { useEventAlerts } from "../briefings/api";
import { latOf, lonOf, type ApiEvent } from "./types";

/** Everything we know about one event: a quake, or a natural event (F5). */
export function EventDetails({ event, onBack }: { event: ApiEvent; onBack(): void }) {
  return isQuake(event) ? <QuakeDetails event={event} onBack={onBack} /> : <NaturalDetails event={event} onBack={onBack} />;
}

function BackButton({ onBack }: { onBack(): void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="-ml-2 mb-3 inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:bg-surface-2 hover:text-fg"
    >
      <ArrowLeft size={16} aria-hidden /> All events
    </button>
  );
}

/** If this event alerted one of your places and the AI wrote a briefing, link to it (F9). */
function BriefingLink({ eventId }: { eventId: string }) {
  const { state } = useAuth();
  const alerts = useEventAlerts(eventId, state.status === "authenticated");
  const withBriefing = alerts.data?.find((a) => a.briefingId);
  if (!withBriefing) return null;
  return (
    <Link
      to={`/briefings?id=${encodeURIComponent(withBriefing.briefingId!)}`}
      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-accent/50 bg-accent/10 px-4 text-sm font-medium text-accent hover:bg-accent/15"
    >
      <FileText size={16} aria-hidden /> Read the AI briefing for {withBriefing.placeName}
    </Link>
  );
}

function WatchLink({ event }: { event: ApiEvent }) {
  return (
    <Link
      to={`/places?lat=${latOf(event).toFixed(3)}&lon=${lonOf(event).toFixed(3)}&name=${encodeURIComponent(placeOf(event))}`}
      className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
    >
      <MapPin size={16} aria-hidden /> Watch this area
    </Link>
  );
}

function OutLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2"
    >
      {children} <ExternalLink size={14} aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/** A NASA EONET event: wildfire, storm, volcano, iceberg… */
function NaturalDetails({ event, onBack }: { event: ApiEvent; onBack(): void }) {
  const severity = SEVERITY_STYLE[event.severity] ?? SEVERITY_STYLE.info!;
  const kind = categoryStyle(event.category);
  const size = formatSize(event);
  const pathLength = event.track?.coordinates.length ?? 0;
  const observations = typeof event.details.observations === "number" ? event.details.observations : null;
  const sources = Array.isArray(event.details.sources) ? (event.details.sources as Array<{ id: string; url: string }>) : [];
  const eonetLink = typeof event.details.eonetLink === "string" ? event.details.eonetLink : null;

  return (
    <article aria-labelledby="event-title" className="p-4">
      <BackButton onBack={onBack} />
      <div className="flex items-start gap-3">
        <EventBadge event={event} size="lg" />
        <div className="min-w-0">
          <h2 id="event-title" className="text-lg font-semibold leading-snug">
            {event.title}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium">{kind.label}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", severity.className)}>{severity.label}</span>
            {event.status === "closed" && (
              <span className="rounded-full bg-slate-500/15 px-2 py-0.5 text-xs font-medium text-muted">Closed</span>
            )}
          </div>
        </div>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {size && <Fact label={event.magnitudeUnit === "kts" ? "Wind" : "Size"} value={size} />}
        <Fact label="Latest update" value={relativeTime(event.sourceUpdatedAt)} sub={localTime(event.sourceUpdatedAt)} />
        <Fact label="Started" value={relativeTime(event.time)} sub={localTime(event.time)} />
        <Fact label="Where (latest)" value={formatCoords(lonOf(event), latOf(event))} />
        {pathLength >= 2 && <Fact label="Path" value={`${pathLength} positions`} />}
        {observations !== null && <Fact label="Observations" value={String(observations)} />}
        {sources.length > 0 && <Fact label="Tracked by" value={sources.map((s) => s.id).join(", ")} />}
      </dl>

      {/* The panel is narrow even on big screens, so: one full-width action, then the two links side by side. */}
      <div className="mt-6 flex flex-col gap-2">
        <BriefingLink eventId={event.id} />
        <div className="flex">
          <WatchLink event={event} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          {event.url && <OutLink href={event.url}>{sources[0]?.id ?? "Source"}</OutLink>}
          {eonetLink && <OutLink href={eonetLink}>EONET data</OutLink>}
        </div>
      </div>
    </article>
  );
}

/** A USGS earthquake. */
function QuakeDetails({ event, onBack }: { event: ApiEvent; onBack(): void }) {
  const severity = SEVERITY_STYLE[event.severity] ?? SEVERITY_STYLE.info!;
  const depth = typeof event.details.depthKm === "number" ? event.details.depthKm : null;
  const revised = event.revisions.length > 1;
  const lat = latOf(event);
  const lon = lonOf(event);

  return (
    <article aria-labelledby="event-title" className="p-4">
      <BackButton onBack={onBack} />

      <div className="flex items-start gap-3">
        <EventBadge event={event} size="lg" />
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

      <div className="mt-4">
        <BriefingLink eventId={event.id} />
      </div>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <WatchLink event={event} />
        {event.url && <OutLink href={event.url}>USGS page</OutLink>}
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
