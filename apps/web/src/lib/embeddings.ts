import { z } from "zod";
import { config } from "@/lib/config";

// An embedder turns texts into vectors that sit near texts of a similar
// meaning, so the knowledge base can be searched by meaning as well as by
// words (src/lib/knowledge.ts).

export type Embedder = {
  model: string;
  dimensions: number;
  // A document's chunks are embedded as "document", a question as "query",
  // which some models embed differently.
  embed(texts: string[], kind: "document" | "query"): Promise<number[][]>;
};

const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";
// voyage-3.5's default size, which the chunks table's vector(1024) matches.
const VOYAGE_DIMENSIONS = 1024;
const BATCH = 128;

const voyageResponse = z.object({
  data: z.array(
    z.object({ index: z.number(), embedding: z.array(z.number()) }),
  ),
});

// Voyage AI's voyage-3.5, the embedding model Anthropic recommends with
// Claude, or undefined without VOYAGE_API_KEY.
export function voyageEmbedder(
  apiKey = config.voyageApiKey,
  post: typeof fetch = fetch,
): Embedder | undefined {
  if (!apiKey) return undefined;
  return {
    model: "voyage-3.5",
    dimensions: VOYAGE_DIMENSIONS,
    async embed(texts, kind) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += BATCH) {
        const batch = texts.slice(start, start + BATCH);
        const response = await post(VOYAGE_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            input: batch,
            model: "voyage-3.5",
            input_type: kind,
          }),
        });
        if (!response.ok) {
          throw new Error(`Voyage AI answered ${response.status}.`);
        }
        const { data } = voyageResponse.parse(await response.json());
        if (data.length !== batch.length) {
          throw new Error(
            `Voyage AI returned ${data.length} embeddings for ${batch.length} texts.`,
          );
        }
        vectors.push(
          ...data
            .toSorted((a, b) => a.index - b.index)
            .map((entry) => entry.embedding),
        );
      }
      return vectors;
    },
  };
}
