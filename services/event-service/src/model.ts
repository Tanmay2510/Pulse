import { Schema, type Connection, type Model } from "mongoose";
import type { GeoEvent } from "@earth-pulse/common";

/** One version in an event's history (e.g. USGS revising a quake from M4.1 to M4.3). */
export interface Revision {
  at: Date;
  magnitude?: number;
  title: string;
}

/** How an event is stored in MongoDB (collection `events` in database `ep_events`). */
export interface EventDoc {
  _id: string; // the GeoEvent id, e.g. "usgs:us7000abcd", so the same quake is always the same document
  source: string;
  externalId: string;
  category: string;
  title: string;
  time: Date;
  sourceUpdatedAt: Date;
  firstSeenAt: Date;
  lastSeenAt: Date;
  status: "open" | "closed";
  severity: string;
  magnitude?: number;
  magnitudeUnit?: string;
  location: { type: "Point"; coordinates: [number, number] }; // GeoJSON: [longitude, latitude]
  track?: { type: "LineString"; coordinates: Array<[number, number]> };
  url?: string;
  details: Record<string, unknown>;
  revisions: Revision[];
  replay?: GeoEvent["replay"];
  /** Only on replays: MongoDB deletes the document after this time. */
  expireAt?: Date;
}

const DAYS = 24 * 60 * 60;

const eventSchema = new Schema<EventDoc>(
  {
    _id: { type: String, required: true },
    source: { type: String, required: true },
    externalId: { type: String, required: true },
    category: { type: String, required: true },
    title: { type: String, required: true },
    time: { type: Date, required: true },
    sourceUpdatedAt: { type: Date, required: true },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    status: { type: String, enum: ["open", "closed"], required: true },
    severity: { type: String, required: true },
    magnitude: Number,
    magnitudeUnit: String,
    location: {
      type: { type: String, enum: ["Point"], required: true },
      coordinates: { type: [Number], required: true },
    },
    track: {
      type: { type: String, enum: ["LineString"] },
      coordinates: { type: [[Number]], default: undefined },
    },
    url: String,
    details: { type: Schema.Types.Mixed, default: {} },
    revisions: [{ _id: false, at: Date, magnitude: Number, title: String }],
    replay: Schema.Types.Mixed,
    expireAt: Date,
  },
  { versionKey: false, minimize: false },
);

// The indexes are what make our questions fast:
eventSchema.index({ location: "2dsphere" }); // "what happened near here?" on a round Earth
eventSchema.index({ category: 1, time: -1 }); // "latest quakes" / "latest wildfires"
eventSchema.index({ time: -1 }); // "everything in the last 24 h"
eventSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 90 * DAYS }); // auto-delete events nobody has seen for 90 days
eventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 }); // replays: delete at their expireAt time (others have no expireAt)

export async function eventModel(connection: Connection): Promise<Model<EventDoc>> {
  const Event = connection.model<EventDoc>("Event", eventSchema, "events");
  await Event.createIndexes();
  return Event;
}
