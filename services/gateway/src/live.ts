import type { Server as HttpServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import { Server } from "socket.io";
import { z } from "zod";
import { TokenError, createRedis, verifyAccessToken, type Logger } from "@earth-pulse/common";
import type { Denylist } from "./middleware";

/**
 * Live updates: the browser keeps a WebSocket (Socket.IO) open to the gateway.
 * Services never talk to browsers directly. They publish to Redis channels:
 *   live:global          -> every connected browser   (room "global")
 *   live:user:{userId}   -> only that user's browsers  (room "user:{userId}")
 * Each message is JSON `{ "event": "<name>", "data": { ... } }`, and the gateway emits `data` under `event`.
 */

export const liveMessageSchema = z.object({
  event: z.string().min(1).max(64),
  data: z.unknown(),
});

/** Which Socket.IO room a Redis channel feeds, or null if it isn't one of ours. */
export function roomForChannel(channel: string): string | null {
  if (channel === "live:global") return "global";
  if (channel.startsWith("live:user:") && channel.length > "live:user:".length) {
    return `user:${channel.slice("live:user:".length)}`;
  }
  return null;
}

export async function attachLive(options: {
  server: HttpServer;
  redisUrl: string;
  secret: string;
  denylist: Denylist;
  logger: Logger;
}) {
  const { logger } = options;
  const io = new Server(options.server, { path: "/socket.io", serveClient: false });

  // The Redis adapter lets several gateway copies share rooms.
  const pub = createRedis(options.redisUrl, logger);
  const sub = pub.duplicate();
  io.adapter(createAdapter(pub, sub));

  // Who is connecting? A valid token puts the socket in its user's room; no token = public updates only.
  io.use(async (socket, next) => {
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== "string" || token === "") return next();
    try {
      const claims = verifyAccessToken(token, options.secret);
      if (await options.denylist.isDenied(claims.jti)) throw new TokenError("revoked");
      socket.data.userId = claims.sub;
      next();
    } catch {
      next(new Error("UNAUTHORIZED")); // the browser refreshes its token and reconnects
    }
  });

  io.on("connection", (socket) => {
    void socket.join("global");
    const userId = socket.data.userId as string | undefined;
    if (userId) void socket.join(`user:${userId}`);
    logger.debug({ socketId: socket.id, userId }, "browser connected");
  });

  // Forward messages that services publish on Redis to the right browsers.
  const live = createRedis(options.redisUrl, logger);
  const forward = (channel: string, raw: string) => {
    const room = roomForChannel(channel);
    const parsed = liveMessageSchema.safeParse(safeJson(raw));
    if (!room || !parsed.success) {
      logger.warn({ channel }, "ignored a malformed live message");
      return;
    }
    // io.local: only this gateway's sockets. Every gateway copy hears the same Redis message.
    io.local.to(room).emit(parsed.data.event, parsed.data.data);
  };
  live.on("message", (channel: string, message: string) => forward(channel, message));
  live.on("pmessage", (_pattern: string, channel: string, message: string) => forward(channel, message));
  await live.subscribe("live:global");
  await live.psubscribe("live:user:*");
  logger.info("live updates ready (Socket.IO on /socket.io)");

  return {
    io,
    async close() {
      await io.close();
      live.disconnect();
      pub.disconnect();
      sub.disconnect();
    },
  };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
