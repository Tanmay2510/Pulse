import { closedVersion, eonetDedupKey, eonetFeedSchema, normalizeEonetEvent } from "@earth-pulse/common";
import type { GeoEvent, Logger } from "@earth-pulse/common";
import type { DedupStore, HealthStore } from "./poller";

/**
 * Remembers which EONET events we last saw as open (Redis hash `eonet:open`: id → event JSON),
 * so we can tell when one disappears from NASA's list.
 */
export interface OpenEventStore {
  all(): Promise<Map<string, GeoEvent>>;
  save(event: GeoEvent): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface EonetPollResult {
  fetched: number;
  published: number;
  unchanged: number;
  skipped: number;
  closed: number;
}

/** EONET updates are slow (hours or days), so dedup notes can live long. */
export const EONET_DEDUP_TTL_SECONDS = 45 * 24 * 60 * 60;

/**
 * One EONET poll (every 10 minutes):
 *   1. fetch open events of the last 30 days, normalize each one
 *   2. publish new or changed ones (dedup by number of observations + latest date)
 *   3. any event we had as open that is no longer in the list → publish it once as "closed"
 */
export function createEonetPoller(deps: {
  fetchFeed: () => Promise<unknown>;
  publish: (event: GeoEvent) => Promise<void>;
  dedup: DedupStore & { forget(key: string): Promise<void> };
  open: OpenEventStore;
  health: HealthStore;
  logger: Logger;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  async function pollOnce(): Promise<EonetPollResult> {
    await deps.health.pollStarted("eonet", now());
    let body: unknown;
    try {
      body = await deps.fetchFeed();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await deps.health.pollFailed("eonet", now(), message);
      throw error;
    }
    const parsed = eonetFeedSchema.safeParse(body);
    if (!parsed.success) {
      await deps.health.pollFailed("eonet", now(), "feed did not look like EONET JSON");
      throw new Error("EONET feed did not look like EONET JSON");
    }

    const result: EonetPollResult = { fetched: parsed.data.events.length, published: 0, unchanged: 0, skipped: 0, closed: 0 };
    const previouslyOpen = await deps.open.all();
    const seenNow = new Set<string>();

    for (const raw of parsed.data.events) {
      const normalized = normalizeEonetEvent(raw);
      if (!normalized.ok) {
        result.skipped++;
        if (normalized.reason === "invalid") deps.logger.warn({ detail: normalized.detail }, "skipped an invalid EONET event");
        continue;
      }
      const event = normalized.event;
      seenNow.add(event.id);

      const key = eonetDedupKey(event);
      if (await deps.dedup.seen(key)) {
        result.unchanged++;
      } else {
        await deps.publish(event); // publish first, then remember (same rule as USGS)
        await deps.dedup.remember(key, EONET_DEDUP_TTL_SECONDS);
        result.published++;
      }
      if (event.status === "open") await deps.open.save(event);
      else await deps.open.remove(event.id);
    }

    // Safety: an empty answer is more likely a hiccup at NASA than "everything ended at once".
    if (result.fetched === 0 && previouslyOpen.size > 0) {
      deps.logger.warn({ previouslyOpen: previouslyOpen.size }, "EONET returned no events; not closing anything this time");
    } else {
      for (const [id, event] of previouslyOpen) {
        if (seenNow.has(id)) continue;
        await deps.publish(closedVersion(event));
        await deps.open.remove(id);
        // If it ever comes back with the same data, it should be published (re-opened) again.
        await deps.dedup.forget(eonetDedupKey(event));
        result.closed++;
      }
    }

    await deps.health.pollSucceeded("eonet", now(), result.fetched, result.published + result.closed);
    deps.logger.info(result, "eonet poll done");
    return result;
  }

  return { pollOnce };
}
