import type { MetadataRoute } from "next";
import { AI_CRAWLERS, site } from "@/site";

// Every crawler may read the whole site, and the answer engines' by name
// (AI_CRAWLERS in src/site.ts).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/" },
      { userAgent: AI_CRAWLERS, allow: "/" },
    ],
    sitemap: `${site.origin}/sitemap.xml`,
  };
}
