import { Schema, type Connection, type Model } from "mongoose";
import { z } from "zod";
import type { WeatherReading } from "@earth-pulse/common";

/**
 * Weather readings live in a MongoDB TIME-SERIES collection (F8).
 * Measurements over time ("every 30 minutes, for each place: temperature, wind, AQI…") are a
 * special shape of data: MongoDB groups readings of the same place (the "metaField") into
 * buckets by time, which stores them compactly and makes "the last 48 hours of place X" fast.
 * Old readings are deleted automatically after 30 days.
 */

export interface ReadingDoc {
  time: Date;
  placeId: string;
  lat: number;
  lon: number;
  temperatureC: number;
  windKmh: number;
  gustKmh: number;
  precipitationMm: number;
  weatherCode: number;
  usAqi: number | null;
  pm25: number | null;
}

const DAYS = 24 * 60 * 60;

const readingSchema = new Schema<ReadingDoc>(
  {
    time: { type: Date, required: true },
    placeId: { type: String, required: true },
    lat: Number,
    lon: Number,
    temperatureC: Number,
    windKmh: Number,
    gustKmh: Number,
    precipitationMm: Number,
    weatherCode: Number,
    usAqi: { type: Number, default: null },
    pm25: { type: Number, default: null },
  },
  {
    versionKey: false,
    timeseries: { timeField: "time", metaField: "placeId", granularity: "minutes" },
    expireAfterSeconds: 30 * DAYS,
  },
);

export async function readingModel(connection: Connection): Promise<Model<ReadingDoc>> {
  const Reading = connection.model<ReadingDoc>("WeatherReading", readingSchema, "weather_readings");
  await Reading.createCollection(); // creates it as a time-series collection the first time
  return Reading;
}

export const weatherQuerySchema = z.object({
  hours: z.coerce.number().int().min(1).max(168).default(48),
});

export function readingToApi(doc: ReadingDoc): WeatherReading {
  return {
    placeId: doc.placeId,
    time: doc.time.toISOString(),
    lat: doc.lat,
    lon: doc.lon,
    temperatureC: doc.temperatureC,
    windKmh: doc.windKmh,
    gustKmh: doc.gustKmh,
    precipitationMm: doc.precipitationMm,
    weatherCode: doc.weatherCode,
    usAqi: doc.usAqi ?? null,
    pm25: doc.pm25 ?? null,
  };
}
