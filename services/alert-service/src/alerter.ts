import type { Alert, GeoEvent, Logger, Place } from "@earth-pulse/common";
import {
  DEDUP_TTL_SECONDS,
  KEYS,
  buildAlert,
  fitsRedisGeo,
  matchEvent,
  needsNearbyCheck,
  notificationFor,
  type MatchMode,
  type NotificationInput,
} from "./rules";

/**
 * The alert pipeline, with every outside system behind a small interface
 * (Redis, MongoDB, Kafka and event-service in real life; in-memory fakes in tests).
 */

/** The "read model" of places: a fast copy built from the places.changes topic (Redis in real life). */
export interface PlaceIndex {
  /** Saves the place and returns the version we had before (null if it's new to us). */
  upsert(place: Place): Promise<Place | null>;
  get(placeId: string): Promise<Place | null>;
  remove(placeId: string): Promise<void>;
  /** Places whose centre is within `km` of the point (their own radius is checked later). */
  near(lon: number, lat: number, km: number): Promise<Place[]>;
}

export interface AlertStore {
  /** Saves the alert, or returns "duplicate" if this place already has an alert for this event. */
  insertAlert(alert: Omit<Alert, "id">): Promise<Alert | "duplicate">;
  insertNotification(notification: NotificationInput): Promise<{ id: string } & Record<string, unknown>>;
}

export interface AlertDeps {
  places: PlaceIndex;
  store: AlertStore;
  dedup: { seen(key: string): Promise<boolean>; remember(key: string, ttlSeconds: number): Promise<void> };
  /** Puts the alert on the `alerts.created` topic (key = userId). */
  publishAlert(alert: Alert): Promise<void>;
  /** Pushes a live message to one user's browser tabs (Redis `live:user:{userId}`). */
  pushToUser(userId: string, event: string, data: unknown): Promise<void>;
  /** Open events already near a place (event-service `/events/near`). */
  fetchNearby(place: Place): Promise<GeoEvent[]>;
  logger: Logger;
  now?: () => Date;
}

export type AlertOutcome = "created" | "duplicate";

export function createAlerter(deps: AlertDeps) {
  const now = deps.now ?? (() => new Date());

  /** Creates one alert unless it already exists (two layers: a Redis note, then MongoDB's unique index). */
  async function tryAlert(place: Place, event: GeoEvent, mode: MatchMode): Promise<AlertOutcome | "no-match"> {
    const match = matchEvent(place, event, now().getTime(), mode);
    if (!match.ok) return "no-match";

    const dedupKey = KEYS.dedup(place.id, event.id);
    if (await deps.dedup.seen(dedupKey)) return "duplicate"; // fast check, no database needed

    const draft = buildAlert(place, event, match, mode === "live" ? "match" : "nearby-on-add", now());
    const saved = await deps.store.insertAlert(draft);
    await deps.dedup.remember(dedupKey, DEDUP_TTL_SECONDS);
    if (saved === "duplicate") return "duplicate";

    const notification = await deps.store.insertNotification(notificationFor(draft));
    await deps.publishAlert(saved);
    await deps.pushToUser(saved.userId, "alert:created", saved);
    await deps.pushToUser(saved.userId, "notification:new", notification);
    deps.logger.info({ placeId: place.id, eventId: event.id, reason: saved.reason }, "alert created");
    return "created";
  }

  return {
    tryAlert,

    /** A new event (or a new version of one) arrived on geo.events.raw: who should hear about it? */
    async onEvent(event: GeoEvent): Promise<{ created: number; duplicates: number }> {
      const result = { created: 0, duplicates: 0 };
      if (event.status !== "open" || !fitsRedisGeo(event.location.lat)) return result;
      // A place's circle is at most 1000 km, so only places within 1000 km can possibly match.
      const candidates = await deps.places.near(event.location.lon, event.location.lat, 1000);
      for (const place of candidates) {
        const outcome = await tryAlert(place, event, "live");
        if (outcome === "created") result.created++;
        if (outcome === "duplicate") result.duplicates++;
      }
      return result;
    },

    /**
     * A place was created or edited (from places.changes). Update the read model, then look around it.
     * While replaying old history (lookAround: false) we only report that it needs a look, because a
     * later message in the topic may delete it: we must not alert about places that no longer exist.
     */
    async onPlaceUpserted(place: Place, options: { lookAround: boolean } = { lookAround: true }) {
      const before = await deps.places.upsert(place);
      if (!needsNearbyCheck(before, place)) return { created: 0, needsLook: false };
      if (!options.lookAround) return { created: 0, needsLook: true };
      return { created: await this.lookAround(place), needsLook: false };
    },

    /** "Already nearby" alerts: open events inside a place's circle right now. */
    async lookAround(place: Place): Promise<number> {
      let created = 0;
      for (const event of await deps.fetchNearby(place)) {
        if ((await tryAlert(place, event, "nearby-on-add")) === "created") created++;
      }
      return created;
    },

    /** After catching up on history: look around the places that needed it and still exist. */
    async lookAroundLater(placeIds: Iterable<string>): Promise<number> {
      let created = 0;
      for (const id of placeIds) {
        const place = await deps.places.get(id);
        if (place) created += await this.lookAround(place);
      }
      return created;
    },

    /** A tombstone: the place was deleted. Forget it (its old alerts stay in the history). */
    async onPlaceDeleted(placeId: string): Promise<void> {
      await deps.places.remove(placeId);
    },
  };
}
