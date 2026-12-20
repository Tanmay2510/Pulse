/** Comparing embeddings (F11): pure maths, no model needed. */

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
