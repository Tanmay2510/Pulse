import { Schema, type Connection, type Model, type Types } from "mongoose";
import { atLeast, type Alert, type Severity } from "@earth-pulse/common";
import type { AlertSnapshot } from "./agent/graph";

/**
 * Briefings (collection `briefings` in database `ep_agent`), and the rules for starting one.
 */

export type BriefingStatus = "queued" | "running" | "done" | "failed" | "skipped";

export interface BriefingDoc {
  _id: Types.ObjectId;
  userId: string;
  placeId: string;
  placeName: string;
  alertIds: string[];
  eventIds: string[];
  /** A short copy of each alert, so the agent needn't ask alert-service. */
  alerts: AlertSnapshot[];
  /** The most serious alert's severity (for filters). */
  severity: Severity;
  status: BriefingStatus;
  progress: Array<{ at: Date; label: string }>;
  report: string | null;
  /** The LangGraph thread (its checkpoints live in `checkpoints` / `checkpoint_writes`). */
  threadId: string;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  read: boolean;
  /** Don't start before this (a short wait so a quake swarm lands in ONE briefing). */
  runAfter: Date;
  createdAt: Date;
  completedAt: Date | null;
  error: string | null;
}

const briefingSchema = new Schema<BriefingDoc>(
  {
    userId: { type: String, required: true },
    placeId: { type: String, required: true },
    placeName: { type: String, required: true },
    alertIds: { type: [String], default: [] },
    eventIds: { type: [String], default: [] },
    alerts: { type: Schema.Types.Mixed, default: () => [] }, // short alert copies (an array)
    severity: { type: String, required: true },
    status: { type: String, enum: ["queued", "running", "done", "failed", "skipped"], required: true },
    progress: [{ _id: false, at: Date, label: String }],
    report: { type: String, default: null },
    threadId: { type: String, required: true },
    usage: { inputTokens: { type: Number, default: 0 }, outputTokens: { type: Number, default: 0 } },
    model: { type: String, default: "" },
    read: { type: Boolean, default: false },
    runAfter: { type: Date, required: true },
    createdAt: { type: Date, required: true },
    completedAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { versionKey: false },
);
briefingSchema.index({ userId: 1, createdAt: -1 });
briefingSchema.index({ status: 1, runAfter: 1 }); // "what should the worker do next?"

export async function briefingModel(connection: Connection): Promise<Model<BriefingDoc>> {
  const Briefing = connection.model<BriefingDoc>("Briefing", briefingSchema, "briefings");
  await Briefing.createIndexes();
  return Briefing;
}

export function briefingToApi(doc: BriefingDoc) {
  return {
    id: String(doc._id),
    userId: doc.userId,
    placeId: doc.placeId,
    placeName: doc.placeName,
    alertIds: doc.alertIds,
    eventIds: doc.eventIds,
    alerts: doc.alerts,
    severity: doc.severity,
    status: doc.status,
    progress: doc.progress.map((p) => ({ at: new Date(p.at).toISOString(), label: p.label })),
    report: doc.report,
    usage: doc.usage,
    model: doc.model,
    read: doc.read,
    createdAt: doc.createdAt.toISOString(),
    completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
    error: doc.error,
  };
}
export type ApiBriefing = ReturnType<typeof briefingToApi>;

// --- Starting a briefing: pure rules ------------------------------------------------------

/** Only alerts that matter get a briefing (an M3 tremble doesn't need an AI report). */
export const shouldBrief = (alert: Pick<Alert, "event">) => atLeast(alert.event.severity, "moderate");

/** Alerts for the same place within 30 minutes share ONE briefing. */
export const DEBOUNCE_SECONDS = 30 * 60;
export const debounceKey = (placeId: string) => `debounce:briefing:${placeId}`;
export const dailyKey = (now: Date) => `agent:daily:${now.toISOString().slice(0, 10)}`;

/** A short copy of an alert for the agent. */
export function snapshotOf(alert: Alert): AlertSnapshot {
  return {
    title: alert.event.title,
    category: alert.event.category,
    severity: alert.event.severity,
    ...(alert.event.magnitude === undefined ? {} : { magnitude: alert.event.magnitude }),
    ...(alert.event.magnitudeUnit ? { magnitudeUnit: alert.event.magnitudeUnit } : {}),
    distanceKm: alert.distanceKm,
    bearing: alert.bearing,
    time: alert.event.time,
    ...(alert.event.url ? { url: alert.event.url } : {}),
    eventId: alert.eventId,
  };
}

const ORDER: Severity[] = ["info", "minor", "moderate", "severe", "extreme"];
export const worse = (a: Severity, b: Severity): Severity => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/** Never keep more than this many alert copies on one briefing (a big swarm can be hundreds). */
export const MAX_ALERTS_PER_BRIEFING = 25;

/** The one-line summary sent with briefings.ready and shown in notifications. */
export function summaryLine(report: string): string {
  const plain = (l: string) =>
    l
      .replace(/^#+\s*/, "") // headings
      .replace(/^\s*([-*]|\d+\.)\s+/, "") // list markers
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // [text](link) → text
      .replace(/[*_`]/g, "")
      .replace(/\s*\(details\)/g, "")
      .trim();
  const firstText = report
    .split("\n")
    .map(plain)
    .find((l) => l.length > 20 && !/^what happened$/i.test(l));
  return (firstText ?? "Your briefing is ready.").slice(0, 200);
}
