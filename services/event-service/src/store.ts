import type { Model } from "mongoose";
import type { GeoEvent } from "@earth-pulse/common";
import type { EventDoc } from "./model";
import { planUpsert, toStoredFields, type UpsertPlan } from "./logic";

/**
 * Saves one incoming GeoEvent ("upsert" = insert it if new, update it if we have it).
 * Returns the plan so the caller knows whether anything changed (and should be pushed live).
 */
export async function saveEvent(
  Event: Model<EventDoc>,
  event: GeoEvent,
  now: Date = new Date(),
): Promise<{ plan: UpsertPlan; doc: EventDoc | null }> {
  const existing = await Event.findById(event.id, { sourceUpdatedAt: 1, magnitude: 1, title: 1, status: 1 }).lean();
  const plan = planUpsert(existing, event);

  switch (plan.kind) {
    case "stale":
      return { plan, doc: null };
    case "touch":
      await Event.updateOne({ _id: event.id }, { $set: { lastSeenAt: now } });
      return { plan, doc: null };
    case "create":
    case "update": {
      const doc = await Event.findOneAndUpdate(
        { _id: event.id },
        {
          $set: toStoredFields(event, now),
          $setOnInsert: { firstSeenAt: now },
          // Keep the history short: the newest 20 versions.
          ...(plan.revision ? { $push: { revisions: { $each: [plan.revision], $slice: -20 } } } : {}),
        },
        { upsert: true, returnDocument: "after", lean: true },
      );
      return { plan, doc: doc as EventDoc | null };
    }
  }
}
