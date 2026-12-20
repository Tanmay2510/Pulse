/**
 * APP LINKS (F11): our own little "link schemes" for the chat, so an answer can point INTO the app:
 *   [Noto quake](event://usgs:us6000m0xl)  → open it on Live Earth and fly the globe there
 *   [37.5, 137.3](geo://37.49,137.27)      → fly the globe to a point
 *   [Wajima](place://<placeId>)            → fly to one of your places
 *   [Briefing](briefing://<briefingId>)    → open that briefing
 * The tools write these links for the model to copy, so the ids are always real.
 */

export const APP_SCHEMES = ["event", "geo", "place", "briefing"] as const;

const LINK = /\[([^\]\n]{1,120})\]\(((?:event|geo|place|briefing):\/\/[^)\s]+)\)/g;

/** Every app link in a text, in order, without repeats. */
export function appLinksIn(text: string): Array<{ label: string; href: string }> {
  const seen = new Set<string>();
  const links: Array<{ label: string; href: string }> = [];
  for (const m of text.matchAll(LINK)) {
    if (seen.has(m[2]!)) continue;
    seen.add(m[2]!);
    links.push({ label: m[1]!, href: m[2]! });
  }
  return links;
}

/**
 * "On the map:" written by CODE from what the tools really returned this turn, so every answer
 * has working links even when a small model forgets to copy them. Links already in the answer,
 * and plain map points (geo://), are left out.
 */
export function mapFooter(answer: string, toolTexts: string[], max = 5): string {
  const inAnswer = new Set(appLinksIn(answer).map((l) => l.href));
  const extra = appLinksIn(toolTexts.join("\n"))
    .filter((l) => !inAnswer.has(l.href) && !l.href.startsWith("geo://"))
    .slice(0, max);
  return extra.length ? `**On the map:** ${extra.map((l) => `[${l.label.replace(/[[\]]/g, "")}](${l.href})`).join(" · ")}` : "";
}
