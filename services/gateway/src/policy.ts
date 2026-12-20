/**
 * The gateway's rules, kept as plain data + pure functions so they're easy to read and test:
 *   - which service handles which path
 *   - which paths are public and which need a logged-in user
 *   - how many requests per minute are allowed
 * Each new feature adds its lines here.
 */

export interface ServiceRoute {
  /** Short name used in logs and /api/health. */
  name: string;
  /** Requests whose path starts with this go to `target`. */
  prefix: string;
  /** The service's base URL, e.g. http://localhost:4001. */
  target: string;
}

export function serviceRoutes(urls: {
  AUTH_URL: string;
  EVENT_URL: string;
  INGEST_URL: string;
  PLACES_URL: string;
  ALERT_URL: string;
  AGENT_URL: string;
}): ServiceRoute[] {
  return [
    { name: "auth", prefix: "/api/auth", target: urls.AUTH_URL },
    { name: "events", prefix: "/api/events", target: urls.EVENT_URL }, // F2
    { name: "ingest", prefix: "/api/sources", target: urls.INGEST_URL }, // F2
    { name: "places", prefix: "/api/places", target: urls.PLACES_URL }, // F6
    { name: "places", prefix: "/api/geocode", target: urls.PLACES_URL }, // F6 (same service)
    { name: "events", prefix: "/api/weather", target: urls.EVENT_URL }, // F8 (event-service, logged in)
    { name: "events", prefix: "/api/stats", target: urls.EVENT_URL }, // F12 (public)
    { name: "alerts", prefix: "/api/alerts", target: urls.ALERT_URL }, // F7
    { name: "alerts", prefix: "/api/notifications", target: urls.ALERT_URL }, // F7 (same service)
    { name: "agent", prefix: "/api/briefings", target: urls.AGENT_URL }, // F9
    { name: "agent", prefix: "/api/approvals", target: urls.AGENT_URL }, // F10 (Approve / Deny)
    { name: "agent", prefix: "/api/chats", target: urls.AGENT_URL }, // F11 (Ask Earth Pulse; 10 messages/min)
  ];
}

export type Access = "public" | "user";

/** Paths anyone may call. Everything else under /api needs a logged-in user (safe default). */
const PUBLIC_ROUTES: Array<{ method: string; path: RegExp }> = [
  // logout is public so it still works after the access token expired (it revokes the refresh token it's given).
  { method: "POST", path: /^\/api\/auth\/(register|login|refresh|logout)$/ },
  { method: "GET", path: /^\/api\/health$/ },
  // F2: anyone may look at the planet's events and the data-source health.
  { method: "GET", path: /^\/api\/events(\/[^/]+)?$/ },
  { method: "GET", path: /^\/api\/sources$/ },
  // F12: the Stats page is public too (counts and rankings, nothing personal).
  { method: "GET", path: /^\/api\/stats$/ },
];

export function accessFor(method: string, path: string): Access {
  return PUBLIC_ROUTES.some((rule) => rule.method === method && rule.path.test(path)) ? "public" : "user";
}

export interface LimitRule {
  /** Name used in the Redis key and the error, e.g. "auth". */
  scope: string;
  limit: number;
  windowSeconds: number;
  /** Count per IP address (before login is known) or per logged-in user. */
  by: "ip" | "user";
  matches: (method: string, path: string) => boolean;
}

export const LIMIT_RULES: LimitRule[] = [
  { scope: "general", limit: 300, windowSeconds: 60, by: "ip", matches: (_m, p) => p.startsWith("/api/") },
  {
    scope: "auth",
    limit: 20,
    windowSeconds: 60,
    by: "ip",
    matches: (m, p) => m === "POST" && /^\/api\/auth\/(login|register)$/.test(p),
  },
  // Ready for later features (F6 geocoding, F11 chat):
  { scope: "geocode", limit: 30, windowSeconds: 60, by: "user", matches: (_m, p) => p === "/api/geocode" },
  {
    scope: "chat",
    limit: 10,
    windowSeconds: 60,
    by: "user",
    matches: (m, p) => m === "POST" && /^\/api\/chats\/[^/]+\/messages$/.test(p),
  },
];

/** The Redis key for one counting window, e.g. `rl:auth:127.0.0.1:29655432`. */
export function rateLimitKey(scope: string, id: string, windowSeconds: number, now: number): string {
  return `rl:${scope}:${id}:${Math.floor(now / 1000 / windowSeconds)}`;
}

/** Seconds until the current window ends (what we tell clients in Retry-After). */
export function secondsUntilWindowEnds(windowSeconds: number, now: number): number {
  const windowMs = windowSeconds * 1000;
  return Math.max(1, Math.ceil((windowMs - (now % windowMs)) / 1000));
}

/** Headers a browser must never be able to set itself. The gateway sets them after checking the token. */
export const TRUSTED_HEADERS = ["x-user-id", "x-internal-token"] as const;
