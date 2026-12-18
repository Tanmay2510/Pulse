/** Every Kafka topic in Earth Pulse. Created by infra/kafka/create-topics.sh. */
export const TOPICS = {
  /** Normalized natural events (quakes, EONET, weather extremes). Key: `{source}:{externalId}`. */
  geoEventsRaw: "geo.events.raw",
  /** Latest version of every watched place. Compacted. Key: placeId. `null` value = deleted. */
  placesChanges: "places.changes",
  /** Weather and air-quality readings per place. Key: placeId. */
  weatherReadings: "weather.readings",
  /** Alerts for users. Key: userId. */
  alertsCreated: "alerts.created",
  /** Finished AI briefings. Key: userId. */
  briefingsReady: "briefings.ready",
  /** Learning-only topic used by the F0 template service demo. */
  demoEvents: "demo.events",
} as const;

export type Topic = (typeof TOPICS)[keyof typeof TOPICS];

/** The dead-letter twin of a topic, where messages go after failing 3 times. */
export function dlqTopic(topic: string): string {
  return `${topic}.dlq`;
}

/** The `type` field used in each message envelope. */
export const EVENT_TYPES = {
  geoEventUpserted: "geo.event.upserted",
  placeUpserted: "place.upserted",
  weatherReadingRecorded: "weather.reading.recorded",
  alertCreated: "alert.created",
  briefingReady: "briefing.ready",
  demoMessage: "demo.message",
} as const;
