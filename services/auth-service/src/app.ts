import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  bearerToken,
  conflict,
  createServiceApp,
  requireInternal,
  requireUser,
  signAccessToken,
  unauthorized,
  verifyAccessToken,
  type HealthCheck,
  type Logger,
} from "@earth-pulse/common";
import { DuplicateEmailError, toPublicUser, type UserRecord, type UserRepo } from "./users";
import { hashToken, newRefreshToken, type TokenStore } from "./token-store";

export interface AuthSettings {
  jwtSecret: string;
  internalToken: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  /** bcrypt work factor: higher = slower to guess, but slower to log in. 10 is a good default. */
  bcryptRounds: number;
}

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));
const password = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

const registerSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(60, "Name must be at most 60 characters"),
  email,
  password,
});
const loginSchema = z.object({ email, password: z.string().min(1, "Enter your password").max(128) });
const refreshSchema = z.object({ refreshToken: z.string().min(1) });
const logoutSchema = z.object({ refreshToken: z.string().min(1).optional() });

/**
 * auth-service's HTTP routes. Every route except /health requires the internal token,
 * so only the gateway (or another service) can call it.
 */
export function createAuthApp(deps: {
  users: UserRepo;
  tokens: TokenStore;
  settings: AuthSettings;
  logger: Logger;
  checks?: Record<string, HealthCheck>;
}) {
  const { users, tokens, settings, logger } = deps;

  // Used when the email isn't registered, so a wrong email takes as long as a wrong password.
  // (Otherwise an attacker could time responses to discover which emails have accounts.)
  const dummyHash = bcrypt.hashSync("not-a-real-password", settings.bcryptRounds);

  /** Creates a fresh access token + refresh token pair for a user. */
  async function startSession(user: UserRecord) {
    const access = signAccessToken(user, settings.jwtSecret, settings.accessTokenTtlSeconds);
    const refreshToken = newRefreshToken();
    await tokens.saveRefresh(hashToken(refreshToken), user.id, settings.refreshTokenTtlSeconds);
    return {
      user: toPublicUser(user),
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken,
    };
  }

  return createServiceApp({
    service: "auth-service",
    logger,
    checks: deps.checks,
    routes: (app) => {
      app.use(requireInternal(settings.internalToken));

      app.post("/auth/register", async (req, res) => {
        const body = registerSchema.parse(req.body);
        if (await users.findByEmail(body.email)) {
          throw conflict("An account with this email already exists");
        }
        const passwordHash = await bcrypt.hash(body.password, settings.bcryptRounds);
        let user: UserRecord;
        try {
          user = await users.create({ name: body.name, email: body.email, passwordHash });
        } catch (error) {
          if (error instanceof DuplicateEmailError) throw conflict("An account with this email already exists");
          throw error;
        }
        logger.info({ userId: user.id }, "user registered");
        res.status(201).json(await startSession(user));
      });

      app.post("/auth/login", async (req, res) => {
        const body = loginSchema.parse(req.body);
        const user = await users.findByEmail(body.email);
        const passwordOk = await bcrypt.compare(body.password, user?.passwordHash ?? dummyHash);
        if (!user || !passwordOk) {
          // Same message either way, so we don't reveal which emails have accounts.
          throw unauthorized("Email or password is incorrect");
        }
        res.json(await startSession(user));
      });

      app.post("/auth/refresh", async (req, res) => {
        const { refreshToken } = refreshSchema.parse(req.body);
        // Rotation: the old refresh token is deleted as it's read, so it can't be used twice.
        const userId = await tokens.takeRefresh(hashToken(refreshToken));
        const user = userId ? await users.findById(userId) : null;
        if (!user) throw unauthorized("Your session has expired. Please log in again");
        const session = await startSession(user);
        res.json({
          accessToken: session.accessToken,
          accessTokenExpiresAt: session.accessTokenExpiresAt,
          refreshToken: session.refreshToken,
        });
      });

      // Works even if the access token already expired: the refresh token in the body is what ends the session.
      app.post("/auth/logout", async (req, res) => {
        const { refreshToken } = logoutSchema.parse(req.body ?? {});
        if (refreshToken) await tokens.takeRefresh(hashToken(refreshToken));
        // Also block the current access token until it would have expired anyway.
        const token = bearerToken(req.header("authorization"));
        if (token) {
          try {
            const claims = verifyAccessToken(token, settings.jwtSecret);
            await tokens.denyAccess(claims.jti, claims.exp - Math.floor(Date.now() / 1000));
            logger.info({ userId: claims.sub }, "user logged out");
          } catch {
            // Already expired or invalid: nothing to block.
          }
        }
        res.status(204).end();
      });

      app.get("/auth/me", requireUser, async (req, res) => {
        const user = await users.findById(req.userId!);
        if (!user) throw unauthorized("This account no longer exists");
        res.json({ user: toPublicUser(user) });
      });
    },
  });
}
