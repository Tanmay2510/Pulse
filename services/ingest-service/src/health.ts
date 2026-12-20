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
  /**
   * F12: ok = the latest poll worked and recently · failing = the LATEST poll failed (shows within one
   * poll, e.g. network off) · stale = no good poll for 3× the cadence · waiting = never polled yet.
   */
  status: "ok" | "failing" | "stale" | "waiting";
  healthy: boolean;
  /** How often it's polled, so the page can say "every 60 s". */
  cadenceSeconds: number;
}

/** Pure: turns a stored hash into the API shape. Healthy = a successful poll within 3× the cadence. */
export function toSourceHealth(
  name: string,
  hash: Record<string, string>,
  cadenceSeconds: number,
  now: number = Date.now(),
): SourceHealth {
  const lastOkAt = hash.lastOkAt || null;
  const lastError = hash.lastError || null; // cleared by the next good poll
  const fresh = lastOkAt !== null && now - Date.parse(lastOkAt) <= cadenceSeconds * 3 * 1000;
  const status = lastError ? "failing" : fresh ? "ok" : lastOkAt ? "stale" : "waiting";
  return {
    name,
    lastPollAt: hash.lastPollAt || null,
    lastOkAt,
    lastError,
    lastCount: Number(hash.lastCount ?? 0),
    emittedTotal: Number(hash.emittedTotal ?? 0),
    status,
    healthy: status === "ok",
    cadenceSeconds,
  };
}
