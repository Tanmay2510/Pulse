import { createServer, type Server } from "node:http";
import express, { type Express } from "express";
import type { Logger } from "../logger";
import { errorHandler, notFoundHandler } from "./errors";

/** A health check throws (or rejects) when the thing it checks is not OK. */
export type HealthCheck = () => Promise<void>;

export interface HealthReport {
  status: "ok" | "degraded";
  service: string;
  checks: Record<string, string>;
}

/** Runs every check (each limited to `timeoutMs`) and reports "ok" or the error. */
export async function runHealthChecks(
  service: string,
  checks: Record<string, HealthCheck>,
  timeoutMs = 2000,
): Promise<HealthReport> {
  const entries = await Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          check(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
          }),
        ]);
        return [name, "ok"] as const;
      } catch (error) {
        return [name, `error: ${error instanceof Error ? error.message : String(error)}`] as const;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  const results = Object.fromEntries(entries);
  const ok = Object.values(results).every((value) => value === "ok");
  return { status: ok ? "ok" : "degraded", service, checks: results };
}

export interface ServiceAppOptions {
  service: string;
  logger: Logger;
  /** Dependencies to check in GET /health, e.g. { mongo, redis, kafka }. */
  checks?: Record<string, HealthCheck>;
  /** Add the service's own routes here. They're registered before the error handlers. */
  routes?: (app: Express) => void;
  /** Read JSON request bodies (default true). The gateway turns this off so bodies pass through to services untouched. */
  parseJson?: boolean;
  /** Runs before everything else, even /health (e.g. trust-proxy settings). */
  before?: (app: Express) => void;
}

/**
 * The Express app every service starts from:
 * JSON bodies, request logging, GET /health, your routes, then 404 + error handling.
 */
export function createServiceApp(options: ServiceAppOptions): Express {
  const { service, logger } = options;
  const app = express();
  app.disable("x-powered-by");
  options.before?.(app);
  if (options.parseJson !== false) app.use(express.json({ limit: "1mb" }));

  app.use((req, res, next) => {
    const started = performance.now();
    res.on("finish", () => {
      logger.debug(
        { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(performance.now() - started) },
        "request",
      );
    });
    next();
  });

  app.get("/health", async (_req, res) => {
    const report = await runHealthChecks(service, options.checks ?? {});
    res.status(report.status === "ok" ? 200 : 503).json(report);
  });

  options.routes?.(app);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}

/** Starts listening on `port`. Resolves once the server is ready. */
export function startHttpServer(app: Express, port: number, logger: Logger): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(app);
    server.once("error", reject);
    server.listen(port, () => {
      logger.info({ port, url: `http://localhost:${port}` }, "http server listening");
      resolve(server);
    });
  });
}

/** Runs `cleanup` once when the process is asked to stop (Ctrl+C), then exits. */
export function onShutdown(logger: Logger, cleanup: () => Promise<void>): void {
  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "shutting down");
    try {
      await cleanup();
      process.exit(0);
    } catch (error) {
      logger.error({ err: error }, "error during shutdown");
      process.exit(1);
    }
  };
  process.once("SIGINT", () => void stop("SIGINT"));
  process.once("SIGTERM", () => void stop("SIGTERM"));
}
