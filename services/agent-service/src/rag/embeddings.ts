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

/**
 * <project root>/.cache/huggingface/ (git-ignored), so a reinstall of node_modules keeps the model.
 * In Docker (F13) the bundled file lives elsewhere, so HF_CACHE_DIR points at a volume instead.
 */
export const MODEL_CACHE_DIR = process.env.HF_CACHE_DIR || fileURLToPath(new URL("../../../../.cache/huggingface/", import.meta.url));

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

// The maths (pure, tested) lives in similarity.ts.
export { cosineSimilarity, rankBySimilarity } from "./similarity";
