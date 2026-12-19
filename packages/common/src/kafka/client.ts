import { Kafka, Partitioners, logLevel, type Admin, type Consumer } from "kafkajs";
import type { Logger } from "../logger";
import type { Redis } from "ioredis";
import type { Envelope } from "../events/envelope";
import { redisIdempotencyStore } from "../redis";
import { processMessage, type EventHandler, type TombstoneHandler } from "./consumer-core";

export type { Admin, Consumer, Kafka };

/** Creates the Kafka client. kafkajs' own log lines are routed into our pino logger. */
export function createKafka(options: { clientId: string; brokers: string[]; logger: Logger }): Kafka {
  const { logger } = options;
  return new Kafka({
    clientId: options.clientId,
    brokers: options.brokers,
    retry: { initialRetryTime: 300, retries: 10 },
    logLevel: logLevel.WARN,
    logCreator:
      () =>
      ({ level, log }) => {
        const { message, ...extra } = log;
        if (level <= logLevel.ERROR) logger.error({ kafka: extra }, message);
        else if (level === logLevel.WARN) logger.warn({ kafka: extra }, message);
        else logger.debug({ kafka: extra }, message);
      },
  });
}

/** Sends messages to Kafka. */
export interface EventProducer {
  /** Send an envelope, or `null` to publish a tombstone ("this key was deleted"). */
  publish(
    topic: string,
    message: { key: string; value: Envelope | null; headers?: Record<string, string> },
  ): Promise<void>;
  /** Send an already-serialized value (used for dead-letter records). */
  publishRaw(topic: string, key: string | null, value: string | null): Promise<void>;
  disconnect(): Promise<void>;
}

export async function createProducer(kafka: Kafka): Promise<EventProducer> {
  const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
  await producer.connect();
  const send = async (topic: string, key: string | null, value: string | null, headers?: Record<string, string>) => {
    await producer.send({ topic, messages: [{ key, value, headers }] });
  };
  return {
    publish: (topic, { key, value, headers }) =>
      send(topic, key, value === null ? null : JSON.stringify(value), headers),
    publishRaw: (topic, key, value) => send(topic, key, value),
    disconnect: () => producer.disconnect(),
  };
}

export interface RunConsumerOptions {
  kafka: Kafka;
  redis: Redis;
  /** Used to send failed messages to `<topic>.dlq`. */
  producer: EventProducer;
  groupId: string;
  topics: string[];
  /** Read from the very first message when this group has never read the topic before. */
  fromBeginning?: boolean;
  onEvent: EventHandler;
  onTombstone?: TombstoneHandler;
  logger: Logger;
  maxAttempts?: number;
  /**
   * Re-read every topic from the very first message on EVERY start (not just the first time).
   * Used to rebuild a read model from a compacted topic (F7). Implies skipIdempotency.
   */
  replayFromStartEachTime?: boolean;
}

/**
 * Starts a consumer group: every message on `topics` goes through processMessage
 * (tombstones, envelope check, once-only processing, retries, dead-letter topic).
 */
export async function runConsumer(options: RunConsumerOptions): Promise<Consumer> {
  const { kafka, groupId, logger } = options;
  // Where each partition starts (needed to rewind; old messages may have been compacted away).
  const starts = new Map<string, string>();
  if (options.replayFromStartEachTime) {
    const admin = kafka.admin();
    await admin.connect();
    try {
      for (const topic of options.topics) {
        for (const p of await admin.fetchTopicOffsets(topic)) starts.set(`${topic}:${p.partition}`, p.low);
      }
    } finally {
      await admin.disconnect();
    }
  }
  const consumer = kafka.consumer({ groupId });
  await consumer.connect();
  await consumer.subscribe({
    topics: options.topics,
    fromBeginning: options.replayFromStartEachTime ? true : (options.fromBeginning ?? false),
  });

  const store = redisIdempotencyStore(options.redis);
  const deadLetter = {
    send: (topic: string, key: string | null, value: string) => options.producer.publishRaw(topic, key, value),
  };

  if (options.replayFromStartEachTime) {
    // As soon as we join the group (first time only), jump every partition we were given back to its start.
    // Done from inside the consumer, so it works even if the previous copy only just stopped.
    let rewound = false;
    consumer.on(consumer.events.GROUP_JOIN, ({ payload }) => {
      if (rewound) return;
      rewound = true;
      for (const [topic, partitions] of Object.entries(payload.memberAssignment)) {
        for (const partition of partitions) {
          consumer.seek({ topic, partition, offset: starts.get(`${topic}:${partition}`) ?? "0" });
        }
      }
      logger.info({ groupId }, "rewound to the start to rebuild");
    });
  }

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      const result = await processMessage(
        {
          topic,
          partition,
          offset: message.offset,
          key: message.key?.toString() ?? null,
          value: message.value?.toString() ?? null,
        },
        {
          groupId,
          onEvent: options.onEvent,
          onTombstone: options.onTombstone,
          store,
          deadLetter,
          logger,
          maxAttempts: options.maxAttempts,
          skipIdempotency: options.replayFromStartEachTime,
        },
      );
      logger.debug({ topic, partition, offset: message.offset, result }, "message handled");
    },
  });
  logger.info({ groupId, topics: options.topics }, "kafka consumer running");
  return consumer;
}
