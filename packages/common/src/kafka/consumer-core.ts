import type { Logger } from "../logger";
import { envelopeSchema, type Envelope } from "../events/envelope";
import { dlqTopic } from "../events/topics";

/**
 * The rules for handling ONE Kafka message, kept free of Kafka itself so they are easy to test:
 *   1. Empty value       -> a "tombstone" (the key was deleted): pass to onTombstone.
 *   2. Not a valid envelope -> straight to the dead-letter topic (retrying can't fix it).
 *   3. Already processed -> skip it (idempotency).
 *   4. Otherwise run the handler, retrying up to `maxAttempts` times,
 *      and if it still fails, send it to the dead-letter topic so the queue keeps moving.
 */

/** A Kafka message reduced to plain strings. */
export interface RawMessage {
  topic: string;
  partition: number;
  offset: string;
  key: string | null;
  value: string | null;
}

export interface HandlerContext {
  topic: string;
  partition: number;
  offset: string;
  key: string | null;
}

export type EventHandler = (envelope: Envelope, ctx: HandlerContext) => Promise<void>;
export type TombstoneHandler = (key: string, ctx: HandlerContext) => Promise<void>;

/** Where we remember processed message ids (Redis in real life, a Map in tests). */
export interface IdempotencyStore {
  seen(key: string): Promise<boolean>;
  remember(key: string, ttlSeconds: number): Promise<void>;
}

/** Where failed messages go (the `<topic>.dlq` topic in real life). */
export interface DeadLetterSink {
  send(topic: string, key: string | null, value: string): Promise<void>;
}

export type ProcessResult = "processed" | "duplicate" | "tombstone" | "dead-lettered";

export interface ProcessOptions {
  groupId: string;
  onEvent: EventHandler;
  onTombstone?: TombstoneHandler;
  store: IdempotencyStore;
  deadLetter: DeadLetterSink;
  logger: Logger;
  maxAttempts?: number;
  /** Wait before retry number `attempt` (1-based). Default: 200 ms, 1 s, 2 s… */
  backoffMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  idempotencyTtlSeconds?: number;
  /**
   * Skip the "already processed?" check. Only for consumers that deliberately re-read a topic
   * from the start (rebuilding a read model, F7) and whose handler is safe to repeat.
   */
  skipIdempotency?: boolean;
}

/** What a dead-lettered message looks like, so someone can inspect or replay it later. */
export interface DeadLetterRecord {
  reason: "invalid-envelope" | "handler-failed";
  error: string;
  attempts: number;
  groupId: string;
  failedAt: string;
  original: RawMessage;
}

const defaultBackoff = (attempt: number) => Math.min(200 * 5 ** (attempt - 1), 2000);
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function idempotencyKey(groupId: string, eventId: string): string {
  return `idem:${groupId}:${eventId}`;
}

export async function processMessage(
  message: RawMessage,
  options: ProcessOptions,
): Promise<ProcessResult> {
  const {
    groupId,
    store,
    logger,
    maxAttempts = 3,
    backoffMs = defaultBackoff,
    sleep = defaultSleep,
    idempotencyTtlSeconds = 7 * 24 * 60 * 60,
  } = options;
  const ctx: HandlerContext = {
    topic: message.topic,
    partition: message.partition,
    offset: message.offset,
    key: message.key,
  };

  const deadLetter = async (reason: DeadLetterRecord["reason"], error: unknown, attempts: number) => {
    const record: DeadLetterRecord = {
      reason,
      error: error instanceof Error ? error.message : String(error),
      attempts,
      groupId,
      failedAt: new Date().toISOString(),
      original: message,
    };
    await options.deadLetter.send(dlqTopic(message.topic), message.key, JSON.stringify(record));
    logger.error({ ...ctx, reason, error: record.error }, "message sent to dead-letter topic");
  };

  // Runs `work` up to maxAttempts times. Returns the last error, or undefined on success.
  const withRetries = async (work: () => Promise<void>): Promise<unknown> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await work();
        return undefined;
      } catch (error) {
        lastError = error;
        logger.warn(
          { ...ctx, attempt, maxAttempts, error: error instanceof Error ? error.message : String(error) },
          "handler failed",
        );
        if (attempt < maxAttempts) await sleep(backoffMs(attempt));
      }
    }
    return lastError;
  };

  // 1. Tombstone: the key was deleted (used by compacted topics such as places.changes).
  if (message.value === null) {
    if (options.onTombstone && message.key !== null) {
      const tombstoneHandler = options.onTombstone;
      const key = message.key;
      const error = await withRetries(() => tombstoneHandler(key, ctx));
      if (error !== undefined) {
        await deadLetter("handler-failed", error, maxAttempts);
        return "dead-lettered";
      }
    }
    return "tombstone";
  }

  // 2. Parse and check the envelope.
  let envelope: Envelope;
  try {
    envelope = envelopeSchema.parse(JSON.parse(message.value)) as Envelope;
  } catch (error) {
    await deadLetter("invalid-envelope", error, 0);
    return "dead-lettered";
  }

  // 3. Idempotency: skip anything this consumer group already handled.
  const key = idempotencyKey(groupId, envelope.eventId);
  if (options.skipIdempotency) {
    const error = await withRetries(() => options.onEvent(envelope, ctx));
    if (error !== undefined) {
      await deadLetter("handler-failed", error, maxAttempts);
      return "dead-lettered";
    }
    return "processed";
  }
  if (await store.seen(key)) {
    logger.debug({ ...ctx, eventId: envelope.eventId }, "duplicate message skipped");
    return "duplicate";
  }

  // 4. Handle with retries; dead-letter if it keeps failing.
  const error = await withRetries(() => options.onEvent(envelope, ctx));
  if (error !== undefined) {
    await deadLetter("handler-failed", error, maxAttempts);
    // Remember it anyway so a redelivery doesn't dead-letter the same message twice.
    await store.remember(key, idempotencyTtlSeconds);
    return "dead-lettered";
  }
  await store.remember(key, idempotencyTtlSeconds);
  return "processed";
}
