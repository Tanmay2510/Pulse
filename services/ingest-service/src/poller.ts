import type { GeoEvent, Logger } from "@earth-pulse/common";
import { normalizeUsgsFeature, usgsDedupKey, usgsFeedSchema, type UsgsFeed } from "@earth-pulse/common";

/** Remembers which versions of events were already published (Redis in real life). */
export interface DedupStore {
  seen(key: string): Promise<boolean>;
  remember(key: string, ttlSeconds: number): Promise<void>;
}

/** Where a source's health is recorded (Redis hash `source:{name}` in real life). */
export interface HealthStore {
  pollStarted(source: string, at: Date): Promise<void>;
  pollSucceeded(source: string, at: Date, count: number, emitted: number): Promise<void>;
  pollFailed(source: string, at: Date, error: string): Promise<void>;
}

export interface PollResult {
  feed: UsgsFeed;
  fetched: number;
  published: number;
  unchanged: number;
  skipped: number;
}

/** Longer than the weekly backfill, so a restart within the week doesn't re-send old quakes. */
export const DEDUP_TTL_SECONDS = 8 * 24 * 60 * 60;

/**
 * One USGS poll: fetch the feed, normalize every quake, and publish only the ones we haven't
 * published in this exact version before. Order matters: publish FIRST, then remember, so a
 * crash in between causes at worst a harmless duplicate, never a lost quake.
 */
export function createUsgsPoller(deps: {
  fetchFeed: (feed: UsgsFeed) => Promise<unknown>;
  publish: (event: GeoEvent) => Promise<void>;
  dedup: DedupStore;
  health: HealthStore;
  logger: Logger;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  async function pollOnce(feed: UsgsFeed): Promise<PollResult> {
    await deps.health.pollStarted("usgs", now());
    let body: unknown;
    try {
      body = await deps.fetchFeed(feed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await deps.health.pollFailed("usgs", now(), message);
      throw error;
    }

    const parsed = usgsFeedSchema.safeParse(body);
    if (!parsed.success) {
      await deps.health.pollFailed("usgs", now(), "feed did not look like USGS GeoJSON");
      throw new Error("USGS feed did not look like GeoJSON");
    }

    const result: PollResult = { feed, fetched: parsed.data.features.length, published: 0, unchanged: 0, skipped: 0 };
    for (const feature of parsed.data.features) {
      const normalized = normalizeUsgsFeature(feature);
      if (!normalized.ok) {
        result.skipped++;
        if (normalized.reason === "invalid") deps.logger.warn({ detail: normalized.detail }, "skipped an invalid USGS feature");
        continue;
      }
      const key = usgsDedupKey(normalized.event);
      if (await deps.dedup.seen(key)) {
        result.unchanged++;
        continue;
      }
      await deps.publish(normalized.event);
      await deps.dedup.remember(key, DEDUP_TTL_SECONDS);
      result.published++;
    }

    await deps.health.pollSucceeded("usgs", now(), result.fetched, result.published);
    deps.logger.info(result, "usgs poll done");
    return result;
  }

  return { pollOnce };
}
