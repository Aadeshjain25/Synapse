import type { MetadataRoute } from "next";

import { GUIDES } from "@/lib/guides";
import { SITE } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE.url, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE.url}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE.url}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE.url}/docs`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/pricing`, changeFrequency: "monthly", priority: 0.8 },
    {
      url: `${SITE.url}/benchmarks`,
      changeFrequency: "monthly",
      priority: 0.7,
    },
    { url: `${SITE.url}/guides`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE.url}/github`, changeFrequency: "daily", priority: 0.8 },
    ...GUIDES.map((g) => ({
      url: `${SITE.url}/guides/${g.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}
