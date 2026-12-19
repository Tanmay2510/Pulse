import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Slider } from "radix-ui";
import { Crosshair, LoaderCircle } from "lucide-react";
import { cn } from "../lib/cn";
import { categoryStyle } from "../earth/categories";
import { GeocodeSearch } from "./GeocodeSearch";
import { formatLatLon } from "./geo";
import { LABELS, WATCHABLE_CATEGORIES, type PlaceInput } from "./types";

/** The form's state: like a PlaceInput, but the spot may not be chosen yet. */
export type DraftPlace = Omit<PlaceInput, "lat" | "lon"> & { lat: number | null; lon: number | null };

interface Props {
  title: string;
  value: DraftPlace;
  /** Every change is reported at once, so the globe can redraw the circle live. */
  onChange(next: DraftPlace): void;
  picking: boolean;
  onTogglePick(): void;
  onSubmit(input: PlaceInput): void;
  onCancel(): void;
  submitLabel: string;
  busy?: boolean;
}

/** Add or edit a place: where (search or pick on globe), what to call it, how far and what to watch. */
export function PlaceForm({ title, value, onChange, picking, onTogglePick, onSubmit, onCancel, submitLabel, busy }: Props) {
  const [touched, setTouched] = useState(false);
  const nameId = useId();
  const set = (patch: Partial<DraftPlace>) => onChange({ ...value, ...patch });

  const errors = {
    where: value.lat === null || value.lon === null ? "Search for a place or pick a spot on the globe" : undefined,
    name: value.name.trim() ? undefined : "Give the place a name",
    categories: value.categories.length ? undefined : "Pick at least one kind of event",
  };
  const valid = !errors.where && !errors.name && !errors.categories;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    onSubmit({ ...value, name: value.name.trim(), lat: value.lat!, lon: value.lon! });
  };

  const toggleCategory = (category: string) =>
    set({
      categories: value.categories.includes(category)
        ? value.categories.filter((c) => c !== category)
        : [...value.categories, category],
    });

  return (
    <form onSubmit={submit} noValidate aria-label={title} className="space-y-5 rounded-xl border border-accent/40 bg-surface p-4 shadow-sm">
      <h2 className="text-base font-semibold">{title}</h2>

      <Section label="Where">
        <GeocodeSearch
          autoFocus={value.lat === null}
          onPick={(result) => set({ lat: result.lat, lon: result.lon, name: value.name.trim() ? value.name : result.name })}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={picking}
            onClick={onTogglePick}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors",
              picking ? "border-accent bg-accent/15 text-accent" : "border-border hover:bg-surface-2",
            )}
          >
            <Crosshair size={16} aria-hidden /> {picking ? "Click the globe…" : "Pick on globe"}
          </button>
          <span className="text-sm text-muted" aria-live="polite">
            {value.lat !== null && value.lon !== null ? formatLatLon(value.lat, value.lon) : "No spot chosen yet"}
          </span>
        </div>
        {touched && errors.where && <p className="mt-1 text-xs text-danger">{errors.where}</p>}
      </Section>

      <div className="space-y-1.5">
        <label htmlFor={nameId} className="block text-sm font-medium">
          Name
        </label>
        <input
          id={nameId}
          value={value.name}
          maxLength={60}
          onChange={(e) => set({ name: e.target.value })}
          aria-invalid={touched && errors.name ? true : undefined}
          className={cn(
            "h-11 w-full rounded-lg border bg-surface px-3 text-base focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 sm:text-sm",
            touched && errors.name ? "border-danger" : "border-border",
          )}
          placeholder="e.g. Grandma's house"
        />
        {touched && errors.name && <p className="text-xs text-danger">{errors.name}</p>}
      </div>

      <Section label="Label">
        <div role="radiogroup" aria-label="Label" className="flex flex-wrap gap-2">
          {LABELS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={value.label === option.value}
              onClick={() => set({ label: option.value })}
              className={cn(
                "h-10 rounded-full border px-4 text-sm font-medium",
                value.label === option.value ? "border-accent bg-accent text-accent-fg" : "border-border hover:bg-surface-2",
              )}
            >
              {option.text}
            </button>
          ))}
        </div>
      </Section>

      <RangeField
        label="Watch radius"
        valueText={`${value.radiusKm} km`}
        min={10}
        max={1000}
        step={10}
        value={value.radiusKm}
        onChange={(radiusKm) => set({ radiusKm })}
        hint="Events inside this circle count as near this place."
      />

      <RangeField
        label="Smallest quake to tell me about"
        valueText={`M ${value.minMagnitude.toFixed(1)}`}
        min={2.5}
        max={8}
        step={0.5}
        value={value.minMagnitude}
        onChange={(minMagnitude) => set({ minMagnitude })}
        hint="M 4.5 is usually felt nearby; M 6+ can cause damage."
      />

      <Section label="What to watch">
        <div role="group" aria-label="Kinds of events to watch" className="flex flex-wrap gap-2">
          {WATCHABLE_CATEGORIES.map((category) => {
            const { label, color, Icon } = categoryStyle(category);
            const on = value.categories.includes(category);
            return (
              <button
                key={category}
                type="button"
                aria-pressed={on}
                onClick={() => toggleCategory(category)}
                className={cn(
                  "inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors",
                  on ? "border-transparent bg-surface-2" : "border-dashed border-border text-muted",
                )}
              >
                <span
                  className={cn("flex size-5 items-center justify-center rounded-full text-slate-950", !on && "opacity-40")}
                  style={{ backgroundColor: color }}
                  aria-hidden
                >
                  <Icon size={12} strokeWidth={2.5} />
                </span>
                {label}
              </button>
            );
          })}
        </div>
        {touched && errors.categories && <p className="mt-1 text-xs text-danger">{errors.categories}</p>}
      </Section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onCancel} className="h-11 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2">
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-medium text-accent-fg hover:opacity-90 disabled:opacity-60"
        >
          {busy && <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden />}
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {children}
    </fieldset>
  );
}

function RangeField(props: {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange(value: number): void;
  hint: string;
}) {
  const labelId = useId();
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span id={labelId} className="text-sm font-medium">
          {props.label}
        </span>
        <span className="text-sm font-semibold tabular-nums">{props.valueText}</span>
      </div>
      <Slider.Root
        aria-labelledby={labelId}
        className="relative flex h-8 touch-none select-none items-center"
        min={props.min}
        max={props.max}
        step={props.step}
        value={[props.value]}
        onValueChange={([v]) => props.onChange(v ?? props.min)}
      >
        <Slider.Track className="relative h-1.5 grow rounded-full bg-surface-2">
          <Slider.Range className="absolute h-full rounded-full bg-accent" />
        </Slider.Track>
        <Slider.Thumb
          aria-label={props.label}
          aria-valuetext={props.valueText}
          className="block size-6 rounded-full border-2 border-accent bg-surface shadow focus-visible:ring-2 focus-visible:ring-accent/40"
        />
      </Slider.Root>
      <p className="text-xs text-muted">{props.hint}</p>
    </div>
  );
}
