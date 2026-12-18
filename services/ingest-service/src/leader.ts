import type { Logger, Redis } from "@earth-pulse/common";

/**
 * Leader election with a Redis lock: if several copies of ingest-service run, only the one
 * holding `lock:ingest:leader` polls the feeds, so USGS is never asked twice and nothing is
 * published twice. The lock expires on its own (90 s) if the leader crashes, so another copy
 * takes over.
 */

/** Where the lock lives (Redis in real life, a Map in tests). */
export interface LockStore {
  /** Takes the lock if nobody holds it. */
  acquire(key: string, owner: string, ttlMs: number): Promise<boolean>;
  /** Extends the lock, but only if `owner` still holds it. */
  renew(key: string, owner: string, ttlMs: number): Promise<boolean>;
  /** Gives the lock back, but only if `owner` holds it. */
  release(key: string, owner: string): Promise<void>;
}

// Lua scripts run inside Redis in one step, so "check the owner, then extend/delete" can't be interrupted.
const RENEW_IF_OWNER = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end`;
const RELEASE_IF_OWNER = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

export function redisLockStore(redis: Redis): LockStore {
  return {
    async acquire(key, owner, ttlMs) {
      return (await redis.set(key, owner, "PX", ttlMs, "NX")) === "OK";
    },
    async renew(key, owner, ttlMs) {
      return Number(await redis.eval(RENEW_IF_OWNER, 1, key, owner, String(ttlMs))) === 1;
    },
    async release(key, owner) {
      await redis.eval(RELEASE_IF_OWNER, 1, key, owner);
    },
  };
}

export class Leadership {
  private leader = false;
  private checkedOnce = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly options: {
      store: LockStore;
      key: string;
      owner: string;
      ttlMs: number;
      logger: Logger;
      onChange?: (isLeader: boolean) => void;
    },
  ) {}

  isLeader(): boolean {
    return this.leader;
  }

  /** Try to become (or stay) the leader. Call regularly, well inside ttlMs. */
  async tick(): Promise<boolean> {
    const { store, key, owner, ttlMs, logger } = this.options;
    let now: boolean;
    try {
      now = this.leader ? await store.renew(key, owner, ttlMs) : await store.acquire(key, owner, ttlMs);
    } catch (error) {
      // Can't reach Redis: safest to assume we're NOT the leader, so we never poll twice.
      logger.warn({ err: (error as Error).message }, "leader lock check failed");
      now = false;
    }
    if (now !== this.leader) {
      this.leader = now;
      logger.info({ owner }, now ? "became the leader: polling feeds" : "standing by: another instance is the leader");
      this.options.onChange?.(now);
    } else if (!this.checkedOnce && !now) {
      logger.info({ owner }, "standing by: another instance is the leader");
    }
    this.checkedOnce = true;
    return now;
  }

  start(everyMs: number): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), everyMs);
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    if (this.leader) await this.options.store.release(this.options.key, this.options.owner).catch(() => {});
    this.leader = false;
  }
}
