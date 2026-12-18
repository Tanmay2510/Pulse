import { useId } from "react";

/** The Earth Pulse mark: a small glowing globe with a pulse line. */
export function Logo({ size = 28 }: { size?: number }) {
  // Each logo needs its own gradient id: if two logos shared one and the first sat inside a
  // hidden element (e.g. the sidebar on phones), the browser wouldn't draw the visible one's globe.
  const gradientId = `ep-logo-${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <defs>
        <radialGradient id={gradientId} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#7dd3fc" />
          <stop offset="55%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#0b1a3a" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="28" fill={`url(#${gradientId})`} />
      <path
        d="M10 34c8-3 14 4 22 1s12-9 22-5"
        fill="none"
        stroke="#e0f2fe"
        strokeWidth="3"
        strokeLinecap="round"
        opacity=".85"
      />
      <circle cx="44" cy="22" r="4" fill="#fb923c" />
    </svg>
  );
}
