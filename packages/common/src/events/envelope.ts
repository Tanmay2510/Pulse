import { randomUUID } from "node:crypto";
import { z } from "zod";

/**
 * Every Kafka message is wrapped in this "envelope", like a parcel label:
 * a unique id (for idempotency), what kind of message it is, when and who sent it.
 */
export const envelopeSchema = z.object({
  eventId: z.uuid(),
  type: z.string().min(1),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  source: z.string().min(1),
  payload: z.unknown(),
});

export type Envelope<T = unknown> = Omit<z.infer<typeof envelopeSchema>, "payload"> & {
  payload: T;
};

/** Wraps a payload in a fresh envelope. Pass `eventId` only to deliberately reuse one. */
export function makeEnvelope<T>(
  type: string,
  source: string,
  payload: T,
  eventId: string = randomUUID(),
): Envelope<T> {
  return {
    eventId,
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    source,
    payload,
  };
}

/** Checks a message's payload against the schema for its type. Throws a ZodError if wrong. */
export function parsePayload<S extends z.ZodType>(envelope: Envelope, schema: S): z.infer<S> {
  return schema.parse(envelope.payload);
}
