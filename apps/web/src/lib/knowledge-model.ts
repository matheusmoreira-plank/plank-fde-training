// The knowledge base's sections: WorkBot's own layout, which
// content/knowledge/AGENTS.md describes and the policy pages read, and which
// each customer's documents fill. This module holds no file or database
// code, so the customer's configuration (src/lib/customer.ts), which
// components import, can check its sections against it.

export const SECTIONS = ["policies", "manuals", "it", "faq", "people"] as const;
export type Section = (typeof SECTIONS)[number];
