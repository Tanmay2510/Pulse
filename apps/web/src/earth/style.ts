/**
 * How quakes look on the globe (docs/UI_GUIDE.md section 2).
 * Colour, height and size all grow with magnitude, so it's never colour alone.
 */

/** Magnitude → colour stops: yellow (M<3) → orange (M4.5) → red (M6) → magenta (M7+). */
const STOPS: Array<[number, [number, number, number]]> = [
  [3, [0xfa, 0xcc, 0x15]],
  [4.5, [0xfb, 0x92, 0x3c]],
  [6, [0xef, 0x44, 0x44]],
  [7, [0xd9, 0x46, 0xef]],
];

export function quakeColor(magnitude: number | undefined): string {
  const m = magnitude ?? 0;
  if (m <= STOPS[0]![0]) return toHex(STOPS[0]![1]);
  for (let i = 1; i < STOPS.length; i++) {
    const [m1, c1] = STOPS[i - 1]!;
    const [m2, c2] = STOPS[i]!;
    if (m <= m2) {
      const t = (m - m1) / (m2 - m1);
      return toHex([0, 1, 2].map((k) => Math.round(c1[k]! + (c2[k]! - c1[k]!) * t)) as [number, number, number]);
    }
  }
  return toHex(STOPS[STOPS.length - 1]![1]);
}

/** How far the point sticks out of the globe (in globe radii). */
export function quakeAltitude(magnitude: number | undefined): number {
  const m = Math.max(0, magnitude ?? 0);
  return 0.005 + Math.min(m, 9) * 0.012;
}

/** Point radius in degrees of arc on the globe. */
export function quakeRadius(magnitude: number | undefined): number {
  const m = Math.max(0, magnitude ?? 0);
  return 0.12 + Math.min(m, 9) * 0.07;
}

/** How far a ripple spreads for a new quake (degrees). */
export function rippleRadius(magnitude: number | undefined): number {
  const m = Math.max(0, magnitude ?? 0);
  return 1.5 + Math.min(m, 9) * 1.2;
}

/**
 * How far away the camera must be (in globe radii above the surface) to fit the whole globe
 * on screen. Tall, narrow phone screens need more distance than wide ones.
 * Assumes the globe library's 50° vertical field of view; adds a 12% margin.
 */
export function overviewAltitude(width: number, height: number): number {
  if (!width || !height) return 2.4;
  const halfVertical = (50 / 2) * (Math.PI / 180);
  const halfNarrowest = Math.atan(Math.tan(halfVertical) * Math.min(width / height, 1));
  const fitting = 1.12 / Math.sin(halfNarrowest) - 1;
  return Math.max(2.4, fitting);
}

export const SEVERITY_STYLE: Record<string, { label: string; className: string }> = {
  info: { label: "Info", className: "bg-slate-400/15 text-slate-500 dark:text-slate-300" },
  minor: { label: "Minor", className: "bg-yellow-400/15 text-yellow-700 dark:text-yellow-300" },
  moderate: { label: "Moderate", className: "bg-orange-400/15 text-orange-700 dark:text-orange-300" },
  severe: { label: "Severe", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  extreme: { label: "Extreme", className: "bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300" },
};

/** Text placed in tooltips is HTML, so anything from outside must be escaped first. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
