import { z } from "zod";

// The contract of /api/generate. The body is what json-render's useUIStream
// sends: the description, and the page on screen as json-render's spec, with
// no root for a fresh page. It also sends a context object, which the route
// ignores. A valid body is answered with a plain text stream of JSON patches.

export const MAX_PROMPT_LENGTH = 2_000;
// The page sent back for an edit goes to the model whole, so its size is
// capped, in elements and in characters of JSON.
export const MAX_ELEMENTS = 200;
export const MAX_SPEC_LENGTH = 100_000;

// The spec's shape only. Its components and props came from the model, and
// the renderer draws only what the catalog has.
const element = z.looseObject({
  type: z.string(),
  props: z.record(z.string(), z.unknown()),
  children: z.array(z.string()).optional(),
});

export const pageSpec = z
  .object({
    root: z.string(),
    elements: z
      .record(z.string(), element)
      .refine((elements) => Object.keys(elements).length <= MAX_ELEMENTS, {
        error: `A page can have at most ${MAX_ELEMENTS} elements.`,
      }),
    state: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((spec) => JSON.stringify(spec).length <= MAX_SPEC_LENGTH, {
    error: "The page is too large to edit.",
  });

export const generateBody = z.object({
  prompt: z.string().trim().min(1).max(MAX_PROMPT_LENGTH),
  currentSpec: pageSpec.nullish(),
});
export type GenerateBody = z.infer<typeof generateBody>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
