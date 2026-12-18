import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";

/**
 * Settings every service needs. Each service adds its own on top (see loadConfig).
 * Defaults point at the local Docker infrastructure from docker-compose.yml.
 */
export const baseEnvShape = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  MONGO_URL: z.string().min(1).default("mongodb://localhost:27018"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6380"),
  KAFKA_BROKERS: z
    .string()
    .min(1)
    .default("localhost:9092")
    .transform((value) =>
      value
        .split(",")
        .map((broker) => broker.trim())
        .filter(Boolean),
    ),
  INTERNAL_TOKEN: z.string().min(16, "INTERNAL_TOKEN must be at least 16 characters"),
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

/**
 * Pure function: checks an environment object against the shared settings plus a
 * service's own settings. Throws a readable ConfigError listing every problem.
 */
export function parseConfig<T extends z.ZodRawShape>(
  env: Record<string, string | undefined>,
  shape: T,
) {
  const schema = z.object({ ...baseEnvShape, ...shape });
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Walks up from `start` to the folder whose package.json declares npm workspaces. */
export function findRepoRoot(start: string = process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    const pkgFile = path.join(dir, "package.json");
    if (existsSync(pkgFile)) {
      try {
        if (JSON.parse(readFileSync(pkgFile, "utf8")).workspaces) return dir;
      } catch {
        // Not valid JSON; keep walking up.
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

/**
 * Loads the repo-root `.env` file into process.env (real environment variables win),
 * then validates everything with parseConfig.
 */
export function loadConfig<T extends z.ZodRawShape>(shape: T) {
  const envFile = path.join(findRepoRoot(), ".env");
  if (existsSync(envFile)) {
    const fromFile = parseEnv(readFileSync(envFile, "utf8")) as Record<string, string>;
    for (const [key, value] of Object.entries(fromFile)) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
  return parseConfig(process.env, shape);
}
