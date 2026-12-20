import { defaultUrlTransform } from "react-markdown";

/**
 * App links in chat answers (F11): `event://`, `geo://`, `place://` and `briefing://`.
 * They're not web addresses, so we turn each one into a place inside the app.
 */
export type AppLink =
  | { kind: "event"; id: string }
  | { kind: "geo"; lat: number; lon: number }
  | { kind: "place"; id: string }
  | { kind: "briefing"; id: string };

/** Reads an app link, or null if it isn't one (or is broken). Pure, so it's tested. */
export function parseAppLink(href: string | undefined | null): AppLink | null {
  if (!href) return null;
  const m = href.trim().match(/^(event|geo|place|briefing):\/\/(.+)$/i);
  if (!m) return null;
  const kind = m[1]!.toLowerCase();
  let rest: string;
  try {
    rest = decodeURIComponent(m[2]!).replace(/\/+$/, "");
  } catch {
    return null;
  }
  if (kind === "geo") {
    const parts = rest.split(",").map((p) => Number(p.trim()));
    if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return null;
    const [lat, lon] = parts as [number, number];
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { kind: "geo", lat, lon };
  }
  if (!/^[\w:.\-]{1,200}$/.test(rest)) return null; // ids are letters, digits, ':', '.', '-', '_'
  return { kind: kind as "event" | "place" | "briefing", id: rest };
}

/** Where an app link takes you. Live Earth flies the globe to ?event / ?at / ?place. */
export function appLinkPath(link: AppLink): string {
  switch (link.kind) {
    case "event":
      return `/?event=${encodeURIComponent(link.id)}`;
    case "geo":
      return `/?at=${link.lat.toFixed(3)},${link.lon.toFixed(3)}`;
    case "place":
      return `/?place=${encodeURIComponent(link.id)}`;
    case "briefing":
      return `/briefings?id=${encodeURIComponent(link.id)}`;
  }
}

/** react-markdown removes links with unknown schemes (a safety default). Keep ours, check the rest as usual. */
export function chatUrlTransform(url: string): string {
  return parseAppLink(url) ? url : defaultUrlTransform(url);
}

/** "?at=37.49,137.27" → { lat, lon }, or null. */
export function parseAtParam(value: string | null): { lat: number; lon: number } | null {
  const link = value ? parseAppLink(`geo://${value}`) : null;
  return link?.kind === "geo" ? { lat: link.lat, lon: link.lon } : null;
}
