import type { GeoEvent, Redis } from "@earth-pulse/common";
import { WINDOWS, activeUntil, fitsRedisGeo, isActive, isRankableQuake } from "./logic";

/**
 * Fast "views" kept in Redis next to the MongoDB copy:
 *   geo:events:active    GEO set: active events ("what's near this point?" in a millisecond)
 *   until:events:active  sorted by "active until" time, used to remove entries once they expire
 *                        (quakes: 7 days after they happened; natural events: 30 days after their latest update)
 *   rank:quakes:24h     sorted by magnitude: the biggest-quakes leaderboard
 *   time:quakes:24h     sorted by time, used to trim the leaderboard to 24 hours
 */
export const VIEW_KEYS = {
  activeGeo: "geo:events:active",
  activeUntil: "until:events:active",
  rankQuakes: "rank:quakes:24h",
  timeQuakes: "time:quakes:24h",
} as const;

export async function updateViews(redis: Redis, event: GeoEvent, now: number): Promise<void> {
  const time = Date.parse(event.time);
  const tx = redis.multi();

  if (isActive(event, now) && fitsRedisGeo(event.location.lat)) {
    tx.geoadd(VIEW_KEYS.activeGeo, event.location.lon, event.location.lat, event.id);
    tx.zadd(VIEW_KEYS.activeUntil, activeUntil(event)!, event.id);
  } else {
    // Closed (F5), too old, or a replay: not active.
    tx.zrem(VIEW_KEYS.activeGeo, event.id);
    tx.zrem(VIEW_KEYS.activeUntil, event.id);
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
    redis.zrangebyscore(VIEW_KEYS.activeUntil, "-inf", now),
  ]);
  if (!oldQuakes.length && !oldActive.length) return;
  const tx = redis.multi();
  if (oldQuakes.length) tx.zrem(VIEW_KEYS.rankQuakes, ...oldQuakes).zrem(VIEW_KEYS.timeQuakes, ...oldQuakes);
  if (oldActive.length) tx.zrem(VIEW_KEYS.activeGeo, ...oldActive).zrem(VIEW_KEYS.activeUntil, ...oldActive);
  await tx.exec();
}

/**
 * One-time upgrade (F5): F2–F4 kept `time:events:active` scored by quake time. Copy those entries
 * to `until:events:active` scored by expiry (time + 7 days), then remove the old key.
 */
export async function migrateViews(redis: Redis): Promise<number> {
  const OLD_KEY = "time:events:active";
  const entries = await redis.zrange(OLD_KEY, 0, -1, "WITHSCORES");
  if (entries.length === 0) return 0;
  const tx = redis.multi();
  for (let i = 0; i < entries.length; i += 2) {
    tx.zadd(VIEW_KEYS.activeUntil, Number(entries[i + 1]) + WINDOWS["7d"], entries[i]!);
  }
  tx.del(OLD_KEY);
  await tx.exec();
  return entries.length / 2;
}
