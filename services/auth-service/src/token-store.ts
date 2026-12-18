import { createHash, randomBytes } from "node:crypto";
import { denylistKey, type Redis } from "@earth-pulse/common";

/**
 * Refresh tokens are long random strings. We store only a SHA-256 hash of each one, so
 * someone who could read Redis still couldn't use the tokens.
 */
export function newRefreshToken(): string {
  return randomBytes(48).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function refreshKey(tokenHash: string): string {
  return `refresh:${tokenHash}`;
}

/** Where sessions are remembered. Redis in real life, a Map in tests. */
export interface TokenStore {
  saveRefresh(tokenHash: string, userId: string, ttlSeconds: number): Promise<void>;
  /** Reads AND deletes in one step, so a refresh token can only ever be used once. */
  takeRefresh(tokenHash: string): Promise<string | null>;
  /** Marks an access token (by its jti) as logged out until it would have expired anyway. */
  denyAccess(jti: string, ttlSeconds: number): Promise<void>;
}

export function redisTokenStore(redis: Redis): TokenStore {
  return {
    async saveRefresh(tokenHash, userId, ttlSeconds) {
      await redis.set(refreshKey(tokenHash), userId, "EX", ttlSeconds);
    },
    async takeRefresh(tokenHash) {
      return redis.getdel(refreshKey(tokenHash));
    },
    async denyAccess(jti, ttlSeconds) {
      await redis.set(denylistKey(jti), "1", "EX", Math.max(1, ttlSeconds));
    },
  };
}
