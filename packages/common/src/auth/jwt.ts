import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { z } from "zod";

/**
 * Access tokens (JWTs) are short-lived "visitor passes". auth-service signs them,
 * the gateway checks them. Both use these helpers, so they always agree.
 */

/** What we put inside an access token. `sub` is the user id, `jti` the token's own id. */
export const accessClaimsSchema = z.object({
  sub: z.string().min(1),
  name: z.string(),
  email: z.string(),
  jti: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
});
export type AccessClaims = z.infer<typeof accessClaimsSchema>;

export interface TokenUser {
  id: string;
  name: string;
  email: string;
}

export interface SignedAccessToken {
  token: string;
  jti: string;
  expiresAt: string;
}

/** Signs an access token for `user`, valid for `ttlSeconds`. */
export function signAccessToken(
  user: TokenUser,
  secret: string,
  ttlSeconds: number,
  now: number = Date.now(),
): SignedAccessToken {
  const jti = randomUUID();
  const iat = Math.floor(now / 1000);
  const exp = iat + ttlSeconds;
  const token = jwt.sign({ sub: user.id, name: user.name, email: user.email, jti, iat, exp }, secret, {
    algorithm: "HS256",
  });
  return { token, jti, expiresAt: new Date(exp * 1000).toISOString() };
}

/** Why a token was refused. */
export class TokenError extends Error {
  override name = "TokenError";
  readonly reason: "expired" | "invalid" | "revoked";

  constructor(reason: "expired" | "invalid" | "revoked") {
    super(
      reason === "expired"
        ? "Your session has expired"
        : reason === "revoked"
          ? "This session was logged out"
          : "Invalid access token",
    );
    this.reason = reason;
  }
}

/** Checks the signature and expiry of an access token and returns what's inside. */
export function verifyAccessToken(token: string, secret: string, now?: number): AccessClaims {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ["HS256"],
      clockTimestamp: now === undefined ? undefined : Math.floor(now / 1000),
    });
    return accessClaimsSchema.parse(decoded);
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) throw new TokenError("expired");
    throw new TokenError("invalid");
  }
}

/** Redis key marking a logged-out access token as no longer valid. */
export function denylistKey(jti: string): string {
  return `deny:jti:${jti}`;
}

/** Pulls the token out of an `Authorization: Bearer <token>` header. */
export function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return match?.[1] ?? null;
}
