import mongoose, { type Connection } from "mongoose";
import type { Logger } from "./logger";

export type { Connection };

/**
 * Opens a connection to one database. Every service owns its own database
 * (e.g. `ep_auth`, `ep_events`) and never reads another service's.
 */
export async function connectMongo(
  url: string,
  dbName: string,
  logger: Logger,
): Promise<Connection> {
  const connection = mongoose.createConnection(url, { dbName, serverSelectionTimeoutMS: 5000 });
  await connection.asPromise();
  logger.info({ dbName }, "mongo connected");
  return connection;
}

/** Health check: asks MongoDB to answer a ping. */
export async function pingMongo(connection: Connection): Promise<void> {
  if (!connection.db) throw new Error("not connected");
  await connection.db.admin().ping();
}
