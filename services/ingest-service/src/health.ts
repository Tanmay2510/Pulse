import type { Redis } from "@earth-pulse/common";
import type { HealthStore } from "./poller";

/** The sources this service polls, and how often (used to decide "healthy"). */
export const SOURCES: Record<string, { cadenceSeconds: number }> = {
  usgs: { cadenceSeconds: 60 },
  eonet: { cadenceSeconds: 600 },
  "open-meteo": { cadenceSeconds: 1800 },
};

export const sourceKey = (name: string) => `source:${name}`;

export function redisHealthStore(redis: Redis): HealthStore {
  return {
    async pollStarted(source, at) {
      await redis.hset(sourceKey(source), "lastPollAt", at.toISOString());
    },
    async pollSucceeded(source, at, count, emitted) {
      await redis
        .multi()
        .hset(sourceKey(source), { lastOkAt: at.toISOString(), lastCount: String(count), lastError: "" })
        .hincrby(sourceKey(source), "emittedTotal", emitted)
        .exec();
    },
    async pollFailed(source, at, error) {
      await redis.hset(sourceKey(source), { lastError: `${at.toISOString()} ${error}`.slice(0, 300) });
    },
  };
}

export interface SourceHealth {
  name: string;
  lastPollAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastCount: number;
  emittedTotal: number;
  healthy: boolean;
}

/** Pure: turns a stored hash into the API shape. Healthy = a successful poll within 3× the cadence. */
export function toSourceHealth(
  name: string,
  hash: Record<string, string>,
  cadenceSeconds: number,
  now: number = Date.now(),
): SourceHealth {
  const lastOkAt = hash.lastOkAt || null;
  return {
    name,
    lastPollAt: hash.lastPollAt || null,
    lastOkAt,
    lastError: hash.lastError || null,
    lastCount: Number(hash.lastCount ?? 0),
    emittedTotal: Number(hash.emittedTotal ?? 0),
    healthy: lastOkAt !== null && now - Date.parse(lastOkAt) <= cadenceSeconds * 3 * 1000,
  };
}
