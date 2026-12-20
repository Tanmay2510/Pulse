import type { ServerResponse } from "node:http";
import { createProxyMiddleware } from "http-proxy-middleware";
import { createServiceApp, type HealthCheck, type Logger } from "@earth-pulse/common";
import { authenticate, rateLimit, type Denylist, type HitCounter } from "./middleware";
import type { ServiceRoute } from "./policy";

export interface GatewayDeps {
  /**
   * Which proxies in front of us to trust for the visitor's real address (X-Forwarded-For).
   * "loopback" = the Vite dev server on this machine; in Docker (F13) nginx is another container,
   * so compose sets "uniquelocal" (private network addresses).
   */
  trustProxy?: string;
  routes: ServiceRoute[];
  counter: HitCounter;
  denylist: Denylist;
  secret: string;
  internalToken: string;
  logger: Logger;
  /** The gateway's own dependencies (Redis), checked in GET /health and /api/health. */
  checks?: Record<string, HealthCheck>;
  /** Asks one service for its health. Replaceable in tests. */
  fetchHealth?: (url: string) => Promise<string>;
}

async function defaultFetchHealth(url: string): Promise<string> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    const body = (await res.json()) as { status?: string };
    return body.status === "ok" ? "ok" : "degraded";
  } catch {
    return "down";
  }
}

/** Sends a JSON error straight on the raw response (used when a proxied service can't be reached). */
function sendJsonError(res: ServerResponse, status: number, code: string, message: string) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code, message } }));
}

/**
 * The gateway: the only door the browser uses.
 * Order matters: per-IP limits → who are you? → per-user limits → /api/health → proxy to the right service.
 */
export function createGatewayApp(deps: GatewayDeps) {
  const { logger } = deps;
  const fetchHealth = deps.fetchHealth ?? defaultFetchHealth;

  return createServiceApp({
    service: "gateway",
    logger,
    checks: deps.checks,
    parseJson: false, // leave bodies untouched so they reach the services exactly as sent
    // Behind a proxy (Vite in dev, nginx in Docker), trust its X-Forwarded-For so req.ip is the real browser.
    before: (app) => app.set("trust proxy", deps.trustProxy ?? "loopback"),
    routes: (app) => {
      app.use("/api", rateLimit(deps.counter, "ip"));
      app.use("/api", authenticate({ secret: deps.secret, internalToken: deps.internalToken, denylist: deps.denylist }));
      app.use("/api", rateLimit(deps.counter, "user"));

      app.get("/api/health", async (_req, res) => {
        const services = Object.fromEntries(
          await Promise.all(
            // One check per service (several path prefixes can lead to the same one).
            [...new Map(deps.routes.map((route) => [route.name, route])).values()].map(
              async (route) => [route.name, await fetchHealth(`${route.target}/health`)] as const,
            ),
          ),
        );
        const gateway = Object.fromEntries(
          await Promise.all(
            Object.entries(deps.checks ?? {}).map(async ([name, check]) => {
              try {
                await check();
                return [name, "ok"] as const;
              } catch {
                return [name, "down"] as const;
              }
            }),
          ),
        );
        const ok = [...Object.values(services), ...Object.values(gateway)].every((s) => s === "ok");
        res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "degraded", gateway, services });
      });

      for (const route of deps.routes) {
        app.use(
          createProxyMiddleware({
            target: route.target,
            changeOrigin: true,
            pathFilter: route.prefix,
            pathRewrite: { "^/api": "" }, // /api/auth/login -> /auth/login on auth-service
            proxyTimeout: 30_000,
            on: {
              error: (err, _req, res) => {
                logger.warn({ service: route.name, err: err.message }, "service unreachable");
                if ("writeHead" in res) {
                  sendJsonError(
                    res as ServerResponse,
                    502,
                    "UPSTREAM_FAILED",
                    `The ${route.name} service isn't responding. Please try again shortly.`,
                  );
                }
              },
            },
          }),
        );
      }
    },
  });
}
