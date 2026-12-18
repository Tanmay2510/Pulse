import type { GeoEvent, Redis } from "@earth-pulse/common";
import { WINDOWS, fitsRedisGeo, isActive, isRankableQuake } from "./logic";

/**
 * Fast "views" kept in Redis next to the MongoDB copy:
 *   geo:events:active   GEO set: open events of the last 7 days ("what's near this point?" in a millisecond)
 *   time:events:active  sorted by time, used to remove entries older than 7 days
 *   rank:quakes:24h     sorted by magnitude: the biggest-quakes leaderboard
 *   time:quakes:24h     sorted by time, used to trim the leaderboard to 24 hours
 */
export const VIEW_KEYS = {
  activeGeo: "geo:events:active",
  activeTime: "time:events:active",
  rankQuakes: "rank:quakes:24h",
  timeQuakes: "time:quakes:24h",
} as const;

export async function updateViews(redis: Redis, event: GeoEvent, now: number): Promise<void> {
  const time = Date.parse(event.time);
  const tx = redis.multi();

  if (isActive(event, now) && fitsRedisGeo(event.location.lat)) {
    tx.geoadd(VIEW_KEYS.activeGeo, event.location.lon, event.location.lat, event.id);
    tx.zadd(VIEW_KEYS.activeTime, time, event.id);
  } else {
    tx.zrem(VIEW_KEYS.activeGeo, event.id);
    tx.zrem(VIEW_KEYS.activeTime, event.id);
  }

  if (isRankableQuake(event, now)) {
    tx.zadd(VIEW_KEYS.rankQuakes, event.magnitude!, event.id);
    tx.zadd(VIEW_KEYS.timeQuakes, time, event.id);
  } else {
    tx.zrem(VIEW_KEYS.rankQuakes, event.id);
    tx.zrem(VIEW_KEYS.timeQuakes, event.id);
  }
  await tx.exec();
  await trimViews(redis, now);
}

/** Removes entries that have aged out of their window. */
export async function trimViews(redis: Redis, now: number): Promise<void> {
  const [oldQuakes, oldActive] = await Promise.all([
    redis.zrangebyscore(VIEW_KEYS.timeQuakes, "-inf", now - WINDOWS["24h"]),
    redis.zrangebyscore(VIEW_KEYS.activeTime, "-inf", now - WINDOWS["7d"]),
  ]);
  if (!oldQuakes.length && !oldActive.length) return;
  const tx = redis.multi();
  if (oldQuakes.length) tx.zrem(VIEW_KEYS.rankQuakes, ...oldQuakes).zrem(VIEW_KEYS.timeQuakes, ...oldQuakes);
  if (oldActive.length) tx.zrem(VIEW_KEYS.activeGeo, ...oldActive).zrem(VIEW_KEYS.activeTime, ...oldActive);
  await tx.exec();
}
