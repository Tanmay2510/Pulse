import type { RequestHandler } from "express";
import {
  AppError,
  TokenError,
  bearerToken,
  denylistKey,
  unauthorized,
  verifyAccessToken,
  type AccessClaims,
  type Redis,
} from "@earth-pulse/common";
import {
  LIMIT_RULES,
  TRUSTED_HEADERS,
  accessFor,
  rateLimitKey,
  secondsUntilWindowEnds,
  type LimitRule,
} from "./policy";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by `authenticate` when the request carries a valid access token. */
      auth?: AccessClaims;
    }
  }
}

/** Counts hits in a time window. Redis in real life, a Map in tests. */
export interface HitCounter {
  hit(key: string, windowSeconds: number): Promise<number>;
}

/** Answers "was this access token logged out?". */
export interface Denylist {
  isDenied(jti: string): Promise<boolean>;
}

/**
 * The full request path. Inside `app.use("/api", ...)` Express hides the "/api" part
 * in req.baseUrl, so we put it back: "/api" + "/auth/login".
 */
function fullPath(req: { baseUrl: string; path: string }): string {
  return req.baseUrl + req.path;
}

export function redisHitCounter(redis: Redis): HitCounter {
  return {
    async hit(key, windowSeconds) {
      const results = await redis.multi().incr(key).expire(key, windowSeconds, "NX").exec();
      return Number(results?.[0]?.[1] ?? 0);
    },
  };
}

export function redisDenylist(redis: Redis): Denylist {
  return {
    isDenied: async (jti) => (await redis.exists(denylistKey(jti))) === 1,
  };
}

/**
 * Rate limiting with fixed one-minute windows: each request adds 1 to a counter in Redis,
 * and once a counter passes its limit the request gets 429 Too Many Requests.
 * `by: "ip"` rules run before login is checked, `by: "user"` rules after.
 */
export function rateLimit(
  counter: HitCounter,
  by: LimitRule["by"],
  rules: LimitRule[] = LIMIT_RULES,
  now: () => number = Date.now,
): RequestHandler {
  return async (req, res, next) => {
    const id = by === "ip" ? req.ip ?? "unknown" : req.auth?.sub;
    if (!id) return next();
    const path = fullPath(req);
    const time = now();
    for (const rule of rules) {
      if (rule.by !== by || !rule.matches(req.method, path)) continue;
      const count = await counter.hit(rateLimitKey(rule.scope, id, rule.windowSeconds, time), rule.windowSeconds);
      if (count > rule.limit) {
        const retryAfter = secondsUntilWindowEnds(rule.windowSeconds, time);
        res.setHeader("Retry-After", String(retryAfter));
        return next(
          new AppError(429, "RATE_LIMITED", `Too many requests. Please wait ${retryAfter} seconds and try again.`, {
            scope: rule.scope,
            retryAfterSeconds: retryAfter,
          }),
        );
      }
    }
    next();
  };
}

/**
 * Checks who is calling:
 *   1. removes any x-user-id / x-internal-token the browser tried to send (it could be faking them)
 *   2. verifies the Bearer access token, if there is one, and that it wasn't logged out
 *   3. refuses non-public paths without a valid token (401)
 *   4. adds the trusted headers the services rely on
 */
export function authenticate(options: { secret: string; internalToken: string; denylist: Denylist }): RequestHandler {
  return async (req, _res, next) => {
    for (const header of TRUSTED_HEADERS) delete req.headers[header];

    const access = accessFor(req.method, fullPath(req));
    const token = bearerToken(req.headers.authorization);
    if (token) {
      try {
        const claims = verifyAccessToken(token, options.secret);
        if (await options.denylist.isDenied(claims.jti)) throw new TokenError("revoked");
        req.auth = claims;
      } catch (error) {
        // A bad token on a public page (e.g. a stale one on the login page) is simply ignored.
        if (access === "user") {
          const reason = error instanceof TokenError ? error.reason : "invalid";
          return next(new AppError(401, "UNAUTHORIZED", (error as Error).message, { reason }));
        }
      }
    }

    if (access === "user" && !req.auth) return next(unauthorized());

    if (req.auth) req.headers["x-user-id"] = req.auth.sub;
    req.headers["x-internal-token"] = options.internalToken;
    next();
  };
}
