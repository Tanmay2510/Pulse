import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { unauthorized } from "./errors";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireUser: the logged-in user's id, as forwarded by the gateway. */
      userId?: string;
    }
  }
}

/** Compares two secrets in constant time, so attackers can't guess them by timing. */
export function tokensMatch(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Only lets through requests that carry the shared `x-internal-token`,
 * i.e. calls from the gateway or another Earth Pulse service.
 */
export function requireInternal(token: string): RequestHandler {
  return (req, _res, next) => {
    const received = req.header("x-internal-token");
    if (!received || !tokensMatch(received, token)) {
      next(unauthorized("Internal token missing or wrong"));
      return;
    }
    next();
  };
}

/**
 * Reads the user id the gateway forwards in `x-user-id`.
 * Always use it AFTER requireInternal, so only the gateway can set that header.
 */
export const requireUser: RequestHandler = (req, _res, next) => {
  const userId = req.header("x-user-id");
  if (!userId) {
    next(unauthorized());
    return;
  }
  req.userId = userId;
  next();
};
