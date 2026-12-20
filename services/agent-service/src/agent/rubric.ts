import { z } from "zod";

/**
 * Checking the agent's work. Small local models make mistakes, so we check in two ways:
 *   1. simple rules we can test exactly (is the disclaimer there? a link? the distance?)
 *   2. the model's own review against the rubric (it may notice invented numbers)
 * And the safety note is always guaranteed at the end, whatever the model wrote.
 */

export const DISCLAIMER =
  "_This is not an official warning. For safety decisions, always follow your local authorities and official agencies._";

export interface RubricInput {
  placeName: string;
  /** Did we gather quake history? Then the briefing must use its numbers. */
  hasHistory: boolean;
  /** Did we gather weather? Then the briefing must mention it. */
  hasWeather: boolean;
}

export interface Verdict {
  pass: boolean;
  missing: string[];
}

/** The rule-based half of the check. Each missing item is phrased so the writer can fix it. */
export function ruleCheck(draft: string, input: RubricInput): Verdict {
  const text = draft.toLowerCase();
  const missing: string[] = [];
  if (!text.includes("not an official warning")) missing.push('the note "This is not an official warning"');
  if (!/\d+(\.\d+)?\s*km\b/i.test(draft)) missing.push("the distance from the place in km");
  if (!text.includes(input.placeName.toLowerCase())) missing.push(`the place name (${input.placeName})`);
  if (!/official|authorit|agency|agencies/.test(text)) missing.push("practical steps that point to official agencies");
  // A year (e.g. 2007) or a count of quakes (e.g. "14 quakes"): plural, so "M7.5 quake" doesn't count.
  if (input.hasHistory && !/\b(19|20)\d{2}\b|\b\d+\s+(earth)?quakes\b/i.test(draft)) {
    missing.push("historical context using the real numbers from the quake history");
  }
  if (input.hasWeather && !/weather|wind|rain|temperature|°c|air quality|aqi/.test(text)) {
    missing.push("what the current weather or air quality means");
  }
  return { pass: missing.length === 0, missing };
}

const graderSchema = z.object({ pass: z.boolean(), missing: z.array(z.string()).default([]) });

/**
 * The model's half of the check: we ask for JSON like {"pass": false, "missing": ["…"]} and
 * validate it with zod. Small models sometimes answer with extra words, so we pull out the first
 * {…} block. If it still isn't valid, we return null and rely on the rules alone.
 */
export function parseGraderReply(reply: string): Verdict | null {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = graderSchema.safeParse(JSON.parse(match[0]));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Both halves together: it passes only if the rules pass and the model (if it answered) agrees. */
export function combineVerdicts(rules: Verdict, model: Verdict | null): Verdict {
  const missing = [...rules.missing, ...(model?.pass === false ? model.missing : [])];
  return { pass: rules.pass && (model?.pass ?? true), missing: [...new Set(missing)].slice(0, 8) };
}

/** Where the facts came from, built in code from real URLs (a small model often drops or mangles links). */
export function sourcesFor(alerts: Array<{ title: string; url?: string }>, fetched: string[]): string[] {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const a of alerts) {
    if (a.url && !seen.has(a.url) && sources.length < 4) {
      seen.add(a.url);
      sources.push(`[${a.title.replace(/[\[\]]/g, "")}](${a.url})`);
    }
  }
  if (fetched.includes("historical_quakes")) sources.push("[USGS earthquake catalog](https://earthquake.usgs.gov/earthquakes/search/)");
  if (fetched.includes("get_weather") || fetched.includes("get_air_quality")) sources.push("[Weather and air quality: Open-Meteo](https://open-meteo.com/)");
  return sources;
}

/** The finished report: the draft, the sources, a note if the check still failed, and the disclaimer guaranteed. */
export function finalizeReport(draft: string, verdict: Verdict | null, sources: string[] = [], extraSection = ""): string {
  let report = draft.trim();
  // Keep the disclaimer as the very last thing: take it out here and put it back at the end.
  report = report.replace(/\n*\s*_?This is not an official warning\.[^\n]*_?\s*$/i, "").trim();
  if (extraSection.trim()) report += `\n\n${extraSection.trim()}`; // e.g. F10's "Suggested action"
  if (sources.length) report += `\n\n## Sources\n${sources.map((s) => `- ${s}`).join("\n")}`;
  if (verdict && !verdict.pass) {
    const items = verdict.missing.filter((m) => !m.includes("official warning"));
    if (items.length) report += `\n\n> Automatic check: please double-check this briefing. The checker flagged: ${items.join("; ")}.`;
  }
  return `${report}\n\n${DISCLAIMER}`;
}
