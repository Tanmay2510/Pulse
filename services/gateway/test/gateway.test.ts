import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger, signAccessToken } from "@earth-pulse/common";
import { createGatewayApp } from "../src/app";
import { LIMIT_RULES, accessFor, rateLimitKey, secondsUntilWindowEnds, serviceRoutes } from "../src/policy";
import type { Denylist, HitCounter } from "../src/middleware";
import { liveMessageSchema, roomForChannel } from "../src/live";

const SECRET = "jwt-secret-for-tests-at-least-32-chars!";
const INTERNAL = "internal-token-for-tests-123";

describe("policy", () => {
  it("knows which paths are public", () => {
    expect(accessFor("POST", "/api/auth/login")).toBe("public");
    expect(accessFor("POST", "/api/auth/register")).toBe("public");
    expect(accessFor("POST", "/api/auth/logout")).toBe("public");
    expect(accessFor("GET", "/api/health")).toBe("public");
    expect(accessFor("GET", "/api/auth/me")).toBe("user");
    expect(accessFor("GET", "/api/anything-else")).toBe("user"); // safe default
    expect(accessFor("GET", "/api/auth/login")).toBe("user"); // method matters
    // F2: events and source health are public to read
    expect(accessFor("GET", "/api/events")).toBe("public");
    expect(accessFor("GET", "/api/events/near")).toBe("public");
    expect(accessFor("GET", "/api/events/usgs:us7000abcd")).toBe("public");
    expect(accessFor("GET", "/api/sources")).toBe("public");
    expect(accessFor("POST", "/api/events")).toBe("user");
  });

  it("routes My Places and place search to places-service, for logged-in users only (F6)", () => {
    const routes = serviceRoutes({ AUTH_URL: "a", EVENT_URL: "e", INGEST_URL: "i", PLACES_URL: "http://places", ALERT_URL: "http://alerts", AGENT_URL: "http://agent" });
    expect(routes.filter((r) => r.target === "http://places").map((r) => r.prefix)).toEqual(["/api/places", "/api/geocode"]);
    expect(accessFor("GET", "/api/places")).toBe("user");
    expect(accessFor("DELETE", "/api/places/abc")).toBe("user");
    expect(accessFor("GET", "/api/geocode")).toBe("user");
    expect(LIMIT_RULES.find((r) => r.scope === "geocode")?.matches("GET", "/api/geocode")).toBe(true);
  });

  it("routes alerts and notifications to alert-service, for logged-in users only (F7)", () => {
    const routes = serviceRoutes({ AUTH_URL: "a", EVENT_URL: "e", INGEST_URL: "i", PLACES_URL: "p", ALERT_URL: "http://alerts", AGENT_URL: "http://agent" });
    expect(routes.filter((r) => r.target === "http://alerts").map((r) => r.prefix)).toEqual(["/api/alerts", "/api/notifications"]);
    expect(accessFor("GET", "/api/notifications/unread-count")).toBe("user");
    expect(accessFor("POST", "/api/notifications/read-all")).toBe("user");
    expect(accessFor("GET", "/api/alerts")).toBe("user");
  });

  it("routes briefings to agent-service, for logged-in users only (F9)", () => {
    const routes = serviceRoutes({ AUTH_URL: "a", EVENT_URL: "e", INGEST_URL: "i", PLACES_URL: "p", ALERT_URL: "l", AGENT_URL: "http://agent" });
    expect(routes.find((r) => r.prefix === "/api/briefings")?.target).toBe("http://agent");
    expect(accessFor("GET", "/api/briefings")).toBe("user");
    expect(accessFor("POST", "/api/briefings/abc/read")).toBe("user");
  });

  it("builds one rate-limit key per window", () => {
    const t = 1_800_000_000_000;
    expect(rateLimitKey("auth", "1.2.3.4", 60, t)).toBe(rateLimitKey("auth", "1.2.3.4", 60, t + 1000));
    expect(rateLimitKey("auth", "1.2.3.4", 60, t)).not.toBe(rateLimitKey("auth", "1.2.3.4", 60, t + 60_000));
    expect(secondsUntilWindowEnds(60, 59_500)).toBe(1);
    expect(secondsUntilWindowEnds(60, 0)).toBe(60);
  });

  it("maps Redis channels to Socket.IO rooms", () => {
    expect(roomForChannel("live:global")).toBe("global");
    expect(roomForChannel("live:user:abc123")).toBe("user:abc123");
    expect(roomForChannel("live:user:")).toBeNull();
    expect(roomForChannel("something-else")).toBeNull();
    expect(liveMessageSchema.safeParse({ event: "notice", data: { message: "hi" } }).success).toBe(true);
    expect(liveMessageSchema.safeParse({ data: 1 }).success).toBe(false);
  });
});

// --- The gateway in action, with a fake auth-service behind it --------------------------------

let upstream: Server;
let gateway: Server;
let base: string;
let seen: Array<{ url: string; headers: IncomingHttpHeaders; body: string }>;
let counts: Map<string, number>;
let denied: Set<string>;
let upstreamUp: boolean;

beforeEach(async () => {
  seen = [];
  counts = new Map();
  denied = new Set();
  upstreamUp = true;

  // A fake auth-service that records what it receives.
  upstream = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ url: req.url ?? "", headers: req.headers, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(req.url === "/health" ? JSON.stringify({ status: upstreamUp ? "ok" : "degraded" }) : '{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => upstream.listen(0, resolve));
  const target = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

  const counter: HitCounter = {
    hit: async (key) => {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return n;
    },
  };
  const denylist: Denylist = { isDenied: async (jti) => denied.has(jti) };

  const app = createGatewayApp({
    routes: [{ name: "auth", prefix: "/api/auth", target }],
    counter,
    denylist,
    secret: SECRET,
    internalToken: INTERNAL,
    logger: createLogger("test", "silent", false),
  });
  gateway = createServer(app);
  await new Promise<void>((resolve) => gateway.listen(0, resolve));
  base = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => gateway.close(() => resolve()));
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

const token = (id = "u1") => signAccessToken({ id, name: "Asha", email: "a@example.com" }, SECRET, 900);

describe("proxying", () => {
  it("forwards /api/auth/login to the service as /auth/login with the body untouched", async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "a@example.com", password: "pw" }),
    });

    expect(res.status).toBe(200);
    expect(seen[0]?.url).toBe("/auth/login");
    expect(JSON.parse(seen[0]!.body)).toEqual({ email: "a@example.com", password: "pw" });
    expect(seen[0]?.headers["x-internal-token"]).toBe(INTERNAL);
  });

  it("removes headers a browser tries to fake, and sets the real user id", async () => {
    await fetch(`${base}/api/auth/me`, {
      headers: { authorization: `Bearer ${token("real-user").token}`, "x-user-id": "admin", "x-internal-token": "fake" },
    });

    expect(seen[0]?.headers["x-user-id"]).toBe("real-user");
    expect(seen[0]?.headers["x-internal-token"]).toBe(INTERNAL);
  });

  it("answers 502 with a clear message when the service is down", async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    const res = await fetch(`${base}/api/auth/login`, { method: "POST", body: "{}" });
    const body = (await res.json()) as { error: { code: string } };

    expect(res.status).toBe(502);
    expect(body.error.code).toBe("UPSTREAM_FAILED");
    await new Promise<void>((resolve) => upstream.listen(0, resolve)); // so afterEach can close it
  });
});

describe("authentication", () => {
  it("needs a token for private paths", async () => {
    const res = await fetch(`${base}/api/auth/me`);
    expect(res.status).toBe(401);
    expect(seen).toHaveLength(0); // never reached the service
  });

  it("refuses a logged-out (denylisted) token", async () => {
    const t = token();
    denied.add(t.jti);
    const res = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${t.token}` } });
    const body = (await res.json()) as { error: { details: { reason: string } } };

    expect(res.status).toBe(401);
    expect(body.error.details.reason).toBe("revoked");
  });

  it("refuses an expired token", async () => {
    const old = signAccessToken({ id: "u1", name: "A", email: "a@example.com" }, SECRET, 60, Date.now() - 600_000);
    const res = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${old.token}` } });
    expect(res.status).toBe(401);
  });

  it("ignores a stale token on public paths (e.g. the login page)", async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { authorization: "Bearer not.a.token" },
      body: "{}",
    });
    expect(res.status).toBe(200);
  });
});

describe("rate limiting", () => {
  it("allows 20 login attempts a minute and refuses the 21st with 429", async () => {
    const attempt = () => fetch(`${base}/api/auth/login`, { method: "POST", body: "{}" });
    for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(200);

    const blocked = await attempt();
    const body = (await blocked.json()) as { error: { code: string; message: string } };
    expect(blocked.status).toBe(429);
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(seen).toHaveLength(20);
  });
});

describe("GET /api/health", () => {
  it("reports each service", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", services: { auth: "ok" } });
  });

  it("is degraded when a service is unhealthy", async () => {
    upstreamUp = false;
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", services: { auth: "degraded" } });
  });
});
