import { describe, expect, it, vi } from "vitest";
import {
  createLogger,
  makeEnvelope,
  processMessage,
  type DeadLetterRecord,
  type DeadLetterSink,
  type IdempotencyStore,
  type ProcessOptions,
  type RawMessage,
} from "../src";

/** An in-memory stand-in for Redis. */
function memoryStore(): IdempotencyStore & { keys: Map<string, number> } {
  const keys = new Map<string, number>();
  return {
    keys,
    seen: async (key) => keys.has(key),
    remember: async (key, ttl) => {
      keys.set(key, ttl);
    },
  };
}

/** An in-memory stand-in for the dead-letter topic. */
function memoryDlq(): DeadLetterSink & { sent: Array<{ topic: string; key: string | null; record: DeadLetterRecord }> } {
  const sent: Array<{ topic: string; key: string | null; record: DeadLetterRecord }> = [];
  return {
    sent,
    send: async (topic, key, value) => {
      sent.push({ topic, key, record: JSON.parse(value) as DeadLetterRecord });
    },
  };
}

const logger = createLogger("test", "silent", false);

function rawMessage(value: string | null, key: string | null = "k1", offset = "0"): RawMessage {
  return { topic: "demo.events", partition: 0, offset, key, value };
}

function options(overrides: Partial<ProcessOptions> = {}) {
  const store = memoryStore();
  const deadLetter = memoryDlq();
  const opts: ProcessOptions = {
    groupId: "test-group",
    onEvent: vi.fn(async () => {}),
    store,
    deadLetter,
    logger,
    sleep: async () => {}, // no real waiting in tests
    ...overrides,
  };
  return { opts, store, deadLetter };
}

describe("processMessage", () => {
  it("processes a valid message once and remembers its eventId", async () => {
    const { opts, store } = options();
    const envelope = makeEnvelope("demo.message", "test", { text: "hello" });

    const result = await processMessage(rawMessage(JSON.stringify(envelope)), opts);

    expect(result).toBe("processed");
    expect(opts.onEvent).toHaveBeenCalledTimes(1);
    expect(store.keys.has(`idem:test-group:${envelope.eventId}`)).toBe(true);
  });

  it("re-processes every message when rebuilding a read model (skipIdempotency, F7)", async () => {
    const { opts, store } = options({ skipIdempotency: true });
    const value = JSON.stringify(makeEnvelope("demo.message", "test", { text: "hello" }));

    expect(await processMessage(rawMessage(value, "k1", "0"), opts)).toBe("processed");
    expect(await processMessage(rawMessage(value, "k1", "0"), opts)).toBe("processed"); // read again after a restart
    expect(opts.onEvent).toHaveBeenCalledTimes(2);
    expect(store.keys.size).toBe(0); // nothing remembered
  });

  it("skips a duplicate (same eventId delivered twice)", async () => {
    const { opts } = options();
    const value = JSON.stringify(makeEnvelope("demo.message", "test", { text: "hello" }));

    const first = await processMessage(rawMessage(value, "k1", "0"), opts);
    const second = await processMessage(rawMessage(value, "k1", "1"), opts);

    expect(first).toBe("processed");
    expect(second).toBe("duplicate");
    expect(opts.onEvent).toHaveBeenCalledTimes(1);
  });

  it("treats the same eventId as new for a DIFFERENT consumer group", async () => {
    const shared = memoryStore();
    const value = JSON.stringify(makeEnvelope("demo.message", "test", { text: "hello" }));
    const a = options({ groupId: "group-a", store: shared });
    const b = options({ groupId: "group-b", store: shared });

    expect(await processMessage(rawMessage(value), a.opts)).toBe("processed");
    expect(await processMessage(rawMessage(value), b.opts)).toBe("processed");
  });

  it("retries a failing handler 3 times, then sends the message to the dead-letter topic", async () => {
    const onEvent = vi.fn(async () => {
      throw new Error("database is down");
    });
    const { opts, deadLetter, store } = options({ onEvent });
    const envelope = makeEnvelope("demo.message", "test", { text: "boom" });

    const result = await processMessage(rawMessage(JSON.stringify(envelope)), opts);

    expect(result).toBe("dead-lettered");
    expect(onEvent).toHaveBeenCalledTimes(3);
    expect(deadLetter.sent).toHaveLength(1);
    expect(deadLetter.sent[0]?.topic).toBe("demo.events.dlq");
    expect(deadLetter.sent[0]?.record).toMatchObject({
      reason: "handler-failed",
      error: "database is down",
      attempts: 3,
      groupId: "test-group",
    });
    // Remembered, so a redelivery won't dead-letter it twice.
    expect(store.keys.has(`idem:test-group:${envelope.eventId}`)).toBe(true);
  });

  it("succeeds if the handler recovers on a retry", async () => {
    let calls = 0;
    const onEvent = vi.fn(async () => {
      calls++;
      if (calls < 2) throw new Error("temporary glitch");
    });
    const { opts, deadLetter } = options({ onEvent });

    const result = await processMessage(
      rawMessage(JSON.stringify(makeEnvelope("demo.message", "test", { text: "x" }))),
      opts,
    );

    expect(result).toBe("processed");
    expect(onEvent).toHaveBeenCalledTimes(2);
    expect(deadLetter.sent).toHaveLength(0);
  });

  it("dead-letters a message that isn't valid JSON, without calling the handler", async () => {
    const { opts, deadLetter } = options();

    const result = await processMessage(rawMessage("this is not json"), opts);

    expect(result).toBe("dead-lettered");
    expect(opts.onEvent).not.toHaveBeenCalled();
    expect(deadLetter.sent[0]?.record.reason).toBe("invalid-envelope");
    expect(deadLetter.sent[0]?.record.original.value).toBe("this is not json");
  });

  it("dead-letters JSON that isn't a proper envelope", async () => {
    const { opts, deadLetter } = options();

    const result = await processMessage(rawMessage(JSON.stringify({ hello: "world" })), opts);

    expect(result).toBe("dead-lettered");
    expect(deadLetter.sent[0]?.record.reason).toBe("invalid-envelope");
  });

  it("passes tombstones (empty value) to onTombstone with the key", async () => {
    const onTombstone = vi.fn(async () => {});
    const { opts } = options({ onTombstone });

    const result = await processMessage(rawMessage(null, "place-42"), opts);

    expect(result).toBe("tombstone");
    expect(onTombstone).toHaveBeenCalledWith("place-42", expect.objectContaining({ key: "place-42" }));
    expect(opts.onEvent).not.toHaveBeenCalled();
  });
});
