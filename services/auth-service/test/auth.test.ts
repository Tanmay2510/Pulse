import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger, verifyAccessToken } from "@earth-pulse/common";
import { createAuthApp } from "../src/app";
import { DuplicateEmailError, type UserRecord, type UserRepo } from "../src/users";
import { hashToken, type TokenStore } from "../src/token-store";

const INTERNAL = "internal-token-for-tests-123";
const SECRET = "jwt-secret-for-tests-at-least-32-chars!";

/** In-memory stand-ins for MongoDB and Redis. */
function memoryUsers(): UserRepo {
  const users = new Map<string, UserRecord>();
  let next = 1;
  return {
    findByEmail: async (email) => [...users.values()].find((u) => u.email === email) ?? null,
    findById: async (id) => users.get(id) ?? null,
    create: async ({ name, email, passwordHash }) => {
      if ([...users.values()].some((u) => u.email === email)) throw new DuplicateEmailError(email);
      const user = { id: `user-${next++}`, name, email, passwordHash, createdAt: new Date() };
      users.set(user.id, user);
      return user;
    },
  };
}

function memoryTokens(): TokenStore & { refresh: Map<string, string>; denied: Map<string, number> } {
  const refresh = new Map<string, string>();
  const denied = new Map<string, number>();
  return {
    refresh,
    denied,
    saveRefresh: async (hash, userId) => {
      refresh.set(hash, userId);
    },
    takeRefresh: async (hash) => {
      const userId = refresh.get(hash) ?? null;
      refresh.delete(hash);
      return userId;
    },
    denyAccess: async (jti, ttl) => {
      denied.set(jti, ttl);
    },
  };
}

let server: Server;
let base: string;
let tokens: ReturnType<typeof memoryTokens>;

beforeEach(async () => {
  tokens = memoryTokens();
  const app = createAuthApp({
    users: memoryUsers(),
    tokens,
    logger: createLogger("test", "silent", false),
    settings: {
      jwtSecret: SECRET,
      internalToken: INTERNAL,
      accessTokenTtlSeconds: 900,
      refreshTokenTtlSeconds: 3600,
      bcryptRounds: 4, // fast for tests; the real service uses 10
    },
  });
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function call(path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-internal-token": INTERNAL, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

const asha = { name: "Asha Rao", email: "Asha@Example.com", password: "correct horse battery" };

describe("register", () => {
  it("creates an account and starts a session", async () => {
    const res = await call("/auth/register", asha);

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: "Asha Rao", email: "asha@example.com" });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(verifyAccessToken(res.body.accessToken, SECRET).sub).toBe(res.body.user.id);
    // Only a hash of the refresh token is stored.
    expect(tokens.refresh.has(hashToken(res.body.refreshToken))).toBe(true);
    expect(tokens.refresh.has(res.body.refreshToken)).toBe(false);
  });

  it("refuses a duplicate email (any capitalisation) with 409", async () => {
    await call("/auth/register", asha);
    const res = await call("/auth/register", { ...asha, email: "ASHA@example.com" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it("explains invalid input", async () => {
    const res = await call("/auth/register", { name: "", email: "not-an-email", password: "short" });
    expect(res.status).toBe(400);
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(["name", "email", "password"]));
  });
});

describe("login", () => {
  beforeEach(async () => {
    await call("/auth/register", asha);
  });

  it("works with the right password", async () => {
    const res = await call("/auth/login", { email: "asha@example.com", password: asha.password });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf("string");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const wrongPassword = await call("/auth/login", { email: "asha@example.com", password: "nope-nope-nope" });
    const unknownEmail = await call("/auth/login", { email: "nobody@example.com", password: "whatever-123" });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });
});

describe("refresh rotation", () => {
  it("swaps a refresh token for a new pair, and the old one stops working", async () => {
    const first = (await call("/auth/register", asha)).body;

    const refreshed = await call("/auth/refresh", { refreshToken: first.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.refreshToken).not.toBe(first.refreshToken);

    const reused = await call("/auth/refresh", { refreshToken: first.refreshToken });
    expect(reused.status).toBe(401);

    const again = await call("/auth/refresh", { refreshToken: refreshed.body.refreshToken });
    expect(again.status).toBe(200);
  });
});

describe("logout and me", () => {
  it("revokes the refresh token and denylists the access token", async () => {
    const session = (await call("/auth/register", asha)).body;
    const res = await call(
      "/auth/logout",
      { refreshToken: session.refreshToken },
      { authorization: `Bearer ${session.accessToken}` },
    );

    expect(res.status).toBe(204);
    expect(tokens.refresh.size).toBe(0);
    const jti = verifyAccessToken(session.accessToken, SECRET).jti;
    expect(tokens.denied.get(jti)).toBeGreaterThan(800); // blocked for the rest of its 15 minutes
    expect((await call("/auth/refresh", { refreshToken: session.refreshToken })).status).toBe(401);
  });

  it("returns the user forwarded by the gateway", async () => {
    const session = (await call("/auth/register", asha)).body;
    const res = await call("/auth/me", undefined, { "x-user-id": session.user.id });
    expect(res.body.user.email).toBe("asha@example.com");
  });
});

describe("only the gateway may call", () => {
  it("rejects requests without the internal token", async () => {
    const res = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@b.co", password: "x" }),
    });
    expect(res.status).toBe(401);
  });

  it("keeps /health open for monitoring", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});
