import { fileURLToPath } from "node:url";
import { Embeddings, type EmbeddingsParams } from "@langchain/core/embeddings";

/**
 * EMBEDDINGS (F11): turning text into a list of numbers (a "vector") that captures its MEANING.
 * Texts that mean similar things get vectors that point in similar directions, even with no
 * words in common: "big tremor in Japan" lands near "M 7.5 - Noto Peninsula, Japan Earthquake".
 *
 * The model is Hugging Face's free `Xenova/all-MiniLM-L6-v2` (384 numbers per text), run on this
 * computer by transformers.js. No account, no key. It downloads once (~23 MB) into `.cache/` at
 * the project root, and loads from there afterwards.
 *
 * It's a LangChain `Embeddings` (same interface as any other embedding model), so tests can swap
 * in a fake one. LangChain's own HuggingFaceTransformersEmbeddings lives in @langchain/community,
 * which would pull in paid-provider SDKs we don't want, so this is the same idea in a few lines.
 */

export const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
export const EMBEDDING_SIZE = 384;

/** <project root>/.cache/huggingface/ (git-ignored), so a reinstall of node_modules keeps the model. */
export const MODEL_CACHE_DIR = fileURLToPath(new URL("../../../../.cache/huggingface/", import.meta.url));

type Extractor = (texts: string[], options: { pooling: "mean"; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

export class MiniLMEmbeddings extends Embeddings {
  private extractor: Promise<Extractor> | null = null;

  constructor(params: EmbeddingsParams = {}) {
    super(params);
  }

  /** Loads the model the first time it's needed (downloading it once if it isn't cached yet). */
  private load(): Promise<Extractor> {
    this.extractor ??= (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = MODEL_CACHE_DIR;
      return (await pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "fp32" })) as unknown as Extractor;
    })().catch((error: unknown) => {
      this.extractor = null; // try again next time (e.g. the network was down)
      throw error;
    });
    return this.extractor;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extract = await this.load();
    // "mean pooling" averages the per-word vectors into one; "normalize" makes every vector length 1.
    const output = await extract(texts, { pooling: "mean", normalize: true });
    return output.tolist();
  }

  async embedQuery(text: string): Promise<number[]> {
    return (await this.embedDocuments([text]))[0]!;
  }
}

/**
 * Cosine similarity: how closely two vectors point the same way.
 * 1 = same meaning, 0 = unrelated (negative = opposite). Length doesn't matter, only direction.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    aa += a[i]! * a[i]!;
    bb += b[i]! * b[i]!;
  }
  return aa === 0 || bb === 0 ? 0 : dot / (Math.sqrt(aa) * Math.sqrt(bb));
}

/** The k items whose vectors are closest to the query's, best first (with their score). */
export function rankBySimilarity<T extends { vector: number[] }>(query: number[], items: T[], k: number, minScore = 0.3): Array<T & { score: number }> {
  return items
    .map((item) => ({ ...item, score: cosineSimilarity(query, item.vector) }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
