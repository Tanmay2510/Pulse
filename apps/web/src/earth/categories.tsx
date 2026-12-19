import {
  Activity,
  CloudLightning,
  Droplets,
  Factory,
  Flame,
  Mountain,
  MountainSnow,
  Snowflake,
  Sun,
  Thermometer,
  Tornado,
  TriangleAlert,
  Waves,
  Wind,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../lib/cn";
import { formatSize } from "./format";
import { quakeColor } from "./style";
import type { ApiEvent } from "./types";

/**
 * How each kind of event looks (docs/UI_GUIDE.md section 2): a colour AND an icon shape,
 * so colour is never the only signal.
 */
export interface CategoryStyle {
  label: string;
  color: string;
  Icon: LucideIcon;
}

export const CATEGORY_STYLE: Record<string, CategoryStyle> = {
  earthquakes: { label: "Earthquakes", color: "#fb923c", Icon: Activity },
  wildfires: { label: "Wildfires", color: "#ff6b35", Icon: Flame },
  severeStorms: { label: "Storms", color: "#38bdf8", Icon: Tornado },
  volcanoes: { label: "Volcanoes", color: "#dc2626", Icon: Mountain },
  floods: { label: "Floods", color: "#3b82f6", Icon: Waves },
  landslides: { label: "Landslides", color: "#a16207", Icon: MountainSnow },
  seaLakeIce: { label: "Sea & lake ice", color: "#a5f3fc", Icon: Snowflake },
  snow: { label: "Snow", color: "#e2e8f0", Icon: Snowflake },
  drought: { label: "Drought", color: "#d97706", Icon: Sun },
  dustHaze: { label: "Dust & haze", color: "#d6b98c", Icon: Wind },
  tempExtremes: { label: "Temperature extremes", color: "#fb7185", Icon: Thermometer },
  manmade: { label: "Man-made", color: "#94a3b8", Icon: TriangleAlert },
  waterColor: { label: "Water colour", color: "#2dd4bf", Icon: Droplets },
  weather: { label: "Extreme weather", color: "#818cf8", Icon: CloudLightning },
  airQuality: { label: "Air quality", color: "#a3e635", Icon: Factory },
};

/** The natural-event categories EONET can send (everything we draw except earthquakes). */
export const NATURAL_CATEGORIES = Object.keys(CATEGORY_STYLE).filter(
  (c) => c !== "earthquakes" && c !== "weather" && c !== "airQuality", // weather/AQ are private to each place (F8)
);

const FALLBACK: CategoryStyle = { label: "Other", color: "#94a3b8", Icon: TriangleAlert };

export function categoryStyle(category: string): CategoryStyle {
  return CATEGORY_STYLE[category] ?? { ...FALLBACK, label: category };
}

export const isQuake = (event: Pick<ApiEvent, "category">) => event.category === "earthquakes";

/** The colour used for an event's chip, dot and marker. */
export function eventColor(event: Pick<ApiEvent, "category" | "magnitude">): string {
  return isQuake(event) ? quakeColor(event.magnitude) : categoryStyle(event.category).color;
}

/**
 * The square chip at the start of a row: a quake shows its magnitude ("4.3"),
 * a natural event shows its category icon.
 */
export function EventBadge({ event, size = "md" }: { event: ApiEvent; size?: "md" | "lg" }) {
  const box = size === "lg" ? "h-12 w-14 rounded-lg text-lg" : "h-8 w-12 rounded-md text-xs";
  if (isQuake(event)) {
    return (
      <span
        className={cn("flex shrink-0 items-center justify-center font-bold text-slate-950", box)}
        style={{ backgroundColor: quakeColor(event.magnitude) }}
      >
        {formatSize(event).replace("M ", "")}
      </span>
    );
  }
  const { Icon, color, label } = categoryStyle(event.category);
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center text-slate-950", box)}
      style={{ backgroundColor: color }}
      title={label}
      aria-hidden // the row and details already say the kind in words
    >
      <Icon size={size === "lg" ? 24 : 16} />
    </span>
  );
}
