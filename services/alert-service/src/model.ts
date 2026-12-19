import { Schema, type Connection, type Model, type Types } from "mongoose";
import type { Alert } from "@earth-pulse/common";

/** An alert as stored (collection `alerts` in database `ep_alerts`). */
export interface AlertDoc extends Omit<Alert, "id" | "createdAt"> {
  _id: Types.ObjectId;
  createdAt: Date;
}

/** One entry in the bell menu (collection `notifications`). */
export interface NotificationDoc {
  _id: Types.ObjectId;
  userId: string;
  kind: "alert" | "briefing" | "approval";
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: Date;
}

const alertSchema = new Schema<AlertDoc>(
  {
    userId: { type: String, required: true },
    placeId: { type: String, required: true },
    placeName: { type: String, required: true },
    eventId: { type: String, required: true },
    event: { type: Schema.Types.Mixed, required: true }, // a snapshot: the event as it was when we alerted
    distanceKm: { type: Number, required: true },
    bearing: { type: String, required: true },
    reason: { type: String, enum: ["match", "nearby-on-add"], required: true },
    briefingId: String,
    read: { type: Boolean, default: false },
    createdAt: { type: Date, required: true },
  },
  { versionKey: false },
);

// The second, permanent layer of dedup: MongoDB refuses a second alert for the same place + event.
alertSchema.index({ placeId: 1, eventId: 1 }, { unique: true });
alertSchema.index({ userId: 1, createdAt: -1 }); // "my latest alerts"
alertSchema.index({ placeId: 1, createdAt: -1 }); // "latest alerts for this place"

const notificationSchema = new Schema<NotificationDoc>(
  {
    userId: { type: String, required: true },
    kind: { type: String, enum: ["alert", "briefing", "approval"], required: true },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    link: { type: String, default: "/" },
    read: { type: Boolean, default: false },
    createdAt: { type: Date, required: true },
  },
  { versionKey: false },
);
notificationSchema.index({ userId: 1, read: 1, createdAt: -1 });

export async function alertModels(connection: Connection): Promise<{ Alert: Model<AlertDoc>; Notification: Model<NotificationDoc> }> {
  const Alert = connection.model<AlertDoc>("Alert", alertSchema, "alerts");
  const Notification = connection.model<NotificationDoc>("Notification", notificationSchema, "notifications");
  await Promise.all([Alert.createIndexes(), Notification.createIndexes()]);
  return { Alert, Notification };
}

export function alertToApi(doc: AlertDoc): Alert {
  return {
    id: String(doc._id),
    userId: doc.userId,
    placeId: doc.placeId,
    placeName: doc.placeName,
    eventId: doc.eventId,
    event: doc.event,
    distanceKm: doc.distanceKm,
    bearing: doc.bearing,
    reason: doc.reason,
    ...(doc.briefingId ? { briefingId: doc.briefingId } : {}),
    read: doc.read,
    createdAt: doc.createdAt.toISOString(),
  };
}

export function notificationToApi(doc: NotificationDoc) {
  return {
    id: String(doc._id),
    userId: doc.userId,
    kind: doc.kind,
    title: doc.title,
    body: doc.body,
    link: doc.link,
    read: doc.read,
    createdAt: doc.createdAt.toISOString(),
  };
}
