import type { MetadataRoute } from "next";
import { dossier } from "@/research";
import { pageOf, questions, site } from "@/site";

// The sitemap from src/site.ts (Day 38), each page with the date its
// answer last changed, never the build's.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: site.origin, lastModified: site.updated },
    ...questions.map((question) => ({
      url: pageOf(question),
      lastModified: question.updated,
    })),
    { url: `${site.origin}/research`, lastModified: dossier.updated },
  ];
}
