import { pino, type Logger } from "pino";

export type { Logger };

/**
 * A pino logger named after the service. In a terminal it prints colourful,
 * human-friendly lines; elsewhere (files, containers) it prints JSON.
 */
export function createLogger(
  name: string,
  level: string = "info",
  pretty: boolean = Boolean(process.stdout.isTTY),
): Logger {
  return pino({
    name,
    level,
    ...(pretty
      ? {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "HH:MM:ss", ignore: "pid,hostname" },
          },
        }
      : {}),
  });
}
