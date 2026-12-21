import { describe, expect, test, vi } from "vitest";
import { voyageEmbedder } from "@/lib/embeddings";

describe("voyageEmbedder", () => {
  test("is undefined without VOYAGE_API_KEY", () => {
    expect(voyageEmbedder("")).toBeUndefined();
  });

  test("embeds texts with voyage-3.5, in order, as documents or a query", async () => {
    const post = vi.fn<typeof fetch>(async () =>
      Response.json({
        data: [
          { index: 1, embedding: [0, 1] },
          { index: 0, embedding: [1, 0] },
        ],
      }),
    );
    const embedder = voyageEmbedder("voyage-key", post)!;

    const vectors = await embedder.embed(["first", "second"], "query");

    expect(embedder).toMatchObject({ model: "voyage-3.5", dimensions: 1024 });
    expect(vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
    const [url, init] = post.mock.calls[0];
    expect(url).toBe("https://api.voyageai.com/v1/embeddings");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer voyage-key",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      input: ["first", "second"],
      model: "voyage-3.5",
      input_type: "query",
    });
  });

  test("fails on an error from Voyage AI", async () => {
    const embedder = voyageEmbedder(
      "voyage-key",
      vi.fn<typeof fetch>(async () => new Response("{}", { status: 429 })),
    )!;

    await expect(embedder.embed(["text"], "document")).rejects.toThrow(
      "Voyage AI answered 429.",
    );
  });
});
