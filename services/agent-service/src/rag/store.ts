import { Schema, type Connection, type Model } from "mongoose";
import type { Embeddings } from "@langchain/core/embeddings";
import { rankBySimilarity } from "./similarity";
import type { KnowledgeItem } from "./knowledge";

/** The knowledge base in MongoDB (collection `embeddings` in `ep_agent`), F11. The texts are made in knowledge.ts. */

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
