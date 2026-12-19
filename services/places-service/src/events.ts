import { EVENT_TYPES, TOPICS, makeEnvelope, type EventProducer, type Place } from "@earth-pulse/common";

/**
 * Publishing to `places.changes`, a COMPACTED topic: Kafka keeps only the newest message per key
 * (key = placeId). So the topic always holds "the latest version of every place", and any service
 * can rebuild the full list by reading it from the start.
 *
 *   created / edited / restored  → the whole place
 *   deleted                      → a "tombstone": the key with a null value, meaning "this place is gone"
 */
export function placeEvents(producer: Pick<EventProducer, "publish">, source: string) {
  return {
    upserted: (place: Place) =>
      producer.publish(TOPICS.placesChanges, {
        key: place.id,
        value: makeEnvelope(EVENT_TYPES.placeUpserted, source, place),
      }),
    deleted: (placeId: string) => producer.publish(TOPICS.placesChanges, { key: placeId, value: null }),
  };
}
