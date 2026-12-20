/**
 * The 24-hour TIMELINE (F12): replay the last day on the globe in about 20 seconds.
 * Pure functions (no React, no clock), so they're tested exactly.
 *
 *   start ─────────────── playhead ───────────── end (= when you opened the timeline)
 *   events up to the playhead are shown; events the playhead just passed get a ripple
 */

export const DAY_MS = 24 * 3600_000;
/** How long the whole day takes to play. */
export const PLAY_DURATION_MS = 20_000;
/** Slider steps: arrow keys move 5 minutes, Page Up/Down one hour. */
export const STEP_MS = 5 * 60_000;

export interface TimelineRange {
  start: number;
  end: number;
}

/** The last 24 hours, ending now (rounded down to the minute, so the labels stay tidy). */
export function dayRange(now: number): TimelineRange {
  const end = Math.floor(now / 60_000) * 60_000;
  return { start: end - DAY_MS, end };
}

/** Events that have "happened" by the playhead (and inside the 24 hours). */
export function eventsUpTo<T extends { time: string }>(events: T[], range: TimelineRange, playhead: number): T[] {
  return events.filter((e) => {
    const t = Date.parse(e.time);
    return t >= range.start && t <= playhead;
  });
}

/**
 * How many events (sorted oldest first) have happened by the playhead: a binary search, so it's
 * instant even for thousands. The page only rebuilds the shown events when this number changes,
 * not on every animation frame (that's what keeps playback smooth).
 */
export function countUpTo<T extends { time: string }>(sortedOldestFirst: T[], playhead: number): number {
  let lo = 0;
  let hi = sortedOldestFirst.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (Date.parse(sortedOldestFirst[mid]!.time) <= playhead) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Events the playhead just passed: after `from`, up to and including `to` (for the ripples). */
export function crossed<T extends { time: string }>(events: T[], from: number, to: number): T[] {
  if (to <= from) return [];
  return events.filter((e) => {
    const t = Date.parse(e.time);
    return t > from && t <= to;
  });
}

/**
 * One animation frame later: move the playhead on by `dtMs` of real time, at a speed that plays
 * the whole day in PLAY_DURATION_MS. Stops (done) at the end.
 */
export function advance(playhead: number, dtMs: number, range: TimelineRange): { playhead: number; done: boolean } {
  const speed = (range.end - range.start) / PLAY_DURATION_MS; // e.g. 86 400 000 ms of day per 20 000 ms
  const next = playhead + Math.max(0, Math.min(dtMs, 250)) * speed; // a long pause (hidden tab) doesn't jump ahead
  return next >= range.end ? { playhead: range.end, done: true } : { playhead: next, done: false };
}

/** "−3 h 45 min" before the end, or "now". */
export function offsetLabel(playhead: number, end: number): string {
  const minutes = Math.round((end - playhead) / 60_000);
  if (minutes <= 0) return "now";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `−${h ? `${h} h ` : ""}${m ? `${m} min` : ""}`.trim();
}
