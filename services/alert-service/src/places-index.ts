import { placeSchema, type Place, type Redis } from "@earth-pulse/common";
import type { PlaceIndex } from "./alerter";
import { KEYS, fitsRedisGeo } from "./rules";

/**
 * The places READ MODEL in Redis, built only from the places.changes topic:
 *   places:geo       GEO set: every place's centre, for "which places are near this event?"
 *   place:{placeId}  the place's rules and owner (JSON)
 * alert-service never reads places-service's database. If these keys are lost, it rebuilds
 * them by re-reading the (compacted) topic from the start.
 */
export function redisPlaceIndex(redis: Redis): PlaceIndex {
  return {
    async upsert(place) {
      const before = await redis.get(KEYS.place(place.id));
      const tx = redis.multi().set(KEYS.place(place.id), JSON.stringify(place));
      if (fitsRedisGeo(place.lat)) tx.geoadd(KEYS.placesGeo, place.lon, place.lat, place.id);
      else tx.zrem(KEYS.placesGeo, place.id); // Redis GEO can't store points this close to a pole
      await tx.exec();
      return before ? parsePlace(before) : null;
    },

    async get(placeId) {
      const value = await redis.get(KEYS.place(placeId));
      return value ? parsePlace(value) : null;
    },

    async remove(placeId) {
      await redis.multi().del(KEYS.place(placeId)).zrem(KEYS.placesGeo, placeId).exec();
    },

    async near(lon, lat, km) {
      // GEOSEARCH places:geo FROMLONLAT lon lat BYRADIUS km km ASC
      const ids = (await redis.geosearch(KEYS.placesGeo, "FROMLONLAT", lon, lat, "BYRADIUS", km, "km", "ASC")) as string[];
      if (ids.length === 0) return [];
      const values = await redis.mget(ids.map(KEYS.place));
      return values.flatMap((value) => {
        const place = value ? parsePlace(value) : null;
        return place ? [place] : [];
      });
    },
  };
}

function parsePlace(json: string): Place | null {
  const parsed = placeSchema.safeParse(JSON.parse(json));
  return parsed.success ? parsed.data : null;
}
