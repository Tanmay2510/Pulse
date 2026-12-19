import { Schema, type Connection, type Model, type Types } from "mongoose";

export const PLACE_LABELS = ["home", "family", "trip", "other"] as const;
export type PlaceLabel = (typeof PLACE_LABELS)[number];

/** How a place is stored in MongoDB (collection `places` in database `ep_places`). */
export interface PlaceDoc {
  _id: Types.ObjectId;
  userId: string;
  name: string;
  label: PlaceLabel;
  location: { type: "Point"; coordinates: [number, number] }; // GeoJSON: [longitude, latitude]
  radiusKm: number;
  minMagnitude: number;
  categories: string[];
  /** Set when deleted. We keep the document (soft delete) so "Undo" can bring it back. */
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const placeSchema = new Schema<PlaceDoc>(
  {
    userId: { type: String, required: true },
    name: { type: String, required: true },
    label: { type: String, enum: PLACE_LABELS, required: true },
    location: {
      type: { type: String, enum: ["Point"], required: true },
      coordinates: { type: [Number], required: true },
    },
    radiusKm: { type: Number, required: true },
    minMagnitude: { type: Number, required: true },
    categories: { type: [String], required: true },
    deletedAt: { type: Date, default: null },
  },
  { versionKey: false, timestamps: true }, // timestamps: Mongoose fills createdAt / updatedAt for us
);

placeSchema.index({ userId: 1, deletedAt: 1 }); // "this user's places that aren't deleted"
placeSchema.index({ location: "2dsphere" }); // "which places are near this point?" (used from F7)

export async function placeModel(connection: Connection): Promise<Model<PlaceDoc>> {
  const Place = connection.model<PlaceDoc>("Place", placeSchema, "places");
  await Place.createIndexes();
  return Place;
}
