import { Schema, type Connection, type Model } from "mongoose";
import type { Embeddings } from "@langchain/core/embeddings";
import type { GeoEvent } from "@earth-pulse/common";
import { rankBySimilarity } from "./embeddings";

/**
 * THE KNOWLEDGE BASE (F11): what the chat can "remember" and find by meaning (RAG).
 * Collection `embeddings` in `ep_agent`: one document per notable event or finished briefing,
 * with a short text and its vector. Filled from Kafka (geo.events.raw, briefings.ready).
 *
 * RAG = Retrieval-Augmented Generation: before answering, LOOK THINGS UP (retrieval), then give
 * what was found to the model along with the question (augmented), and let it answer (generation).
 */

export type KnowledgeKind = "event" | "briefing";

/** What we store and search, minus the vector. */
export interface KnowledgeItem {
  kind: KnowledgeKind;
  /** The event or briefing id. One knowledge document per refId (idempotent). */
  refId: string;
  /** Briefings are private to their owner; events are public (null). */
  userId: string | null;
  title: string;
  /** The text that gets embedded (what "meaning" is computed from). */
  text: string;
  /** When it happened (events) or was written (briefings). */
  at: string;
  /** For links: where it is. */
  lat?: number;
  lon?: number;
  /** Replayed quakes disappear after a day, so their knowledge does too. */
  expireAt?: Date | null;
}

export interface KnowledgeDoc extends KnowledgeItem {
  vector: number[];
  createdAt: Date;
}

const knowledgeSchema = new Schema<KnowledgeDoc>(
  {
    kind: { type: String, enum: ["event", "briefing"], required: true },
    refId: { type: String, required: true },
    userId: { type: String, default: null },
    title: { type: String, required: true },
    text: { type: String, required: true },
    at: { type: String, required: true },
    lat: Number,
    lon: Number,
    vector: { type: [Number], required: true },
    expireAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
  },
  { versionKey: false },
);
knowledgeSchema.index({ refId: 1 }, { unique: true }); // one per event/briefing: re-sending is harmless
knowledgeSchema.index({ userId: 1 });
knowledgeSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 }); // TTL: MongoDB deletes expired replays

export async function knowledgeModel(connection: Connection): Promise<Model<KnowledgeDoc>> {
  const Knowledge = connection.model<KnowledgeDoc>("Knowledge", knowledgeSchema, "embeddings");
  await Knowledge.createIndexes();
  return Knowledge;
}

const CATEGORY_WORDS: Record<string, string> = {
  earthquakes: "earthquake",
  wildfires: "wildfire",
  severeStorms: "storm (tropical cyclone)",
  volcanoes: "volcano eruption",
  floods: "flood",
  seaLakeIce: "iceberg / sea ice",
  landslides: "landslide",
};

/**
 * Which events are worth remembering, and the text to embed for each. Pure, so it's tested.
 * Kept: quakes of M5 or more, and every NASA natural event. Skipped: small quakes (noise) and
 * weather extremes (they are private: they reveal where someone's place is).
 */
export function eventKnowledge(event: GeoEvent): KnowledgeItem | null {
  if (event.source === "open-meteo") return null; // private to the place's owner
  if (event.category === "earthquakes" && (event.magnitude ?? 0) < 5) return null;
  const when = (event.replay?.originalTime ?? event.time).slice(0, 10);
  const what = CATEGORY_WORDS[event.category] ?? event.category;
  const size = event.magnitude === undefined ? "" : event.category === "earthquakes" ? `, magnitude ${event.magnitude}` : `, ${event.magnitude} ${event.magnitudeUnit ?? ""}`.trimEnd();
  const depth = typeof event.details.depthKm === "number" ? `, ${Math.round(event.details.depthKm)} km deep` : "";
  const replay = event.replay ? ` (a replay of the ${event.replay.scenario} sequence)` : "";
  return {
    kind: "event",
    refId: event.id,
    userId: null,
    title: event.title.replace(/^\[Replay\]\s*/, ""),
    text: `${event.title.replace(/^\[Replay\]\s*/, "")}. ${/^[aeiou]/i.test(what) ? "An" : "A"} ${what} on ${when}${size}${depth}, at latitude ${event.location.lat.toFixed(2)}, longitude ${event.location.lon.toFixed(2)}${replay}.`,
    at: event.replay?.originalTime ?? event.time,
    lat: event.location.lat,
    lon: event.location.lon,
    expireAt: event.replay ? new Date(Date.now() + 24 * 3600_000) : null,
  };
}

/** A finished briefing as knowledge: the place, what happened and how unusual it was. */
export function briefingKnowledge(b: {
  id: string;
  userId: string;
  placeName: string;
  report: string;
  createdAt: Date;
  alerts: Array<{ title: string; lat?: number; lon?: number }>;
}): KnowledgeItem {
  const plain = b.report
    .replace(/^#+\s*/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_>`]/g, "")
    .replace(/This is not an official warning[\s\S]*$/i, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
  const first = b.alerts[0];
  return {
    kind: "briefing",
    refId: b.id,
    userId: b.userId,
    title: `Briefing for ${b.placeName} (${b.createdAt.toISOString().slice(0, 10)})`,
    text: `Risk briefing for ${b.placeName}. ${plain}`.slice(0, 1200),
    at: b.createdAt.toISOString(),
    ...(first?.lat !== undefined && first?.lon !== undefined ? { lat: first.lat, lon: first.lon } : {}),
  };
}

/** How a search hit is shown to the model: a ready-made app link it can copy. */
export function hitLine(hit: KnowledgeItem & { score: number }): string {
  const link = hit.kind === "briefing" ? `[${hit.title}](briefing://${hit.refId})` : `[${hit.title}](event://${hit.refId})`;
  const where = hit.lat !== undefined && hit.lon !== undefined ? `, map: [${hit.lat.toFixed(2)}, ${hit.lon.toFixed(2)}](geo://${hit.lat.toFixed(2)},${hit.lon.toFixed(2)})` : "";
  const snippet = hit.kind === "briefing" ? ` ${hit.text.replace(/^Risk briefing for [^.]*\.\s*/, "").slice(0, 260)}` : "";
  return `- ${link} (${hit.at.slice(0, 10)}, match ${hit.score.toFixed(2)}${where})${snippet}`;
}

/** The knowledge base: add (idempotent) and search by meaning. */
export function knowledgeStore(Knowledge: Model<KnowledgeDoc>, embeddings: Embeddings) {
  return {
    /** Adds or refreshes an item. Skips the (slow-ish) embedding when the text hasn't changed. */
    async upsert(item: KnowledgeItem): Promise<"added" | "updated" | "unchanged"> {
      const existing = await Knowledge.findOne({ refId: item.refId }, { text: 1 }).lean();
      if (existing?.text === item.text) return "unchanged";
      const vector = await embeddings.embedQuery(item.text);
      await Knowledge.updateOne({ refId: item.refId }, { $set: { ...item, vector }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
      return existing ? "updated" : "added";
    },

    /**
     * The k items closest in meaning to the question: all public events plus THIS user's briefings.
     * Cosine similarity is worked out here in Node (fine for thousands of items; MongoDB's own
     * vector search only exists on its paid cloud, Atlas).
     */
    async search(userId: string, query: string, k = 5) {
      const vector = await embeddings.embedQuery(query);
      const items = await Knowledge.find({ $or: [{ userId: null }, { userId }] }, { _id: 0, createdAt: 0, expireAt: 0 })
        .sort({ at: -1 })
        .limit(5000)
        .lean();
      return rankBySimilarity(vector, items as Array<KnowledgeItem & { vector: number[] }>, k);
    },
  };
}
export type KnowledgeStore = ReturnType<typeof knowledgeStore>;
