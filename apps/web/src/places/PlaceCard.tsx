import { LoaderCircle, Locate, MapPin, Pencil, Trash2 } from "lucide-react";
import { categoryStyle } from "../earth/categories";
import { formatLatLon } from "./geo";
import { isDraftId } from "./list";
import { LABELS, type Place } from "./types";

/** One watched place: what, where, how far, and its actions. */
export function PlaceCard({
  place,
  onEdit,
  onDelete,
  onShow,
}: {
  place: Place;
  onEdit(): void;
  onDelete(): void;
  onShow(): void;
}) {
  const saving = isDraftId(place.id);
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
            {/* The status badge gets real alert counts in F7. */}
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {saving ? "Saving…" : "Watching"}
            </span>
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
