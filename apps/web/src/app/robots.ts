import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/nagpur/", "/pune/", "/mumbai/", "/cuisine/"],
      disallow: ["/api/", "/search?"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
