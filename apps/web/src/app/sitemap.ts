import type { MetadataRoute } from "next";
import { db } from "@tablr/db";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const cities = ["nagpur", "pune", "mumbai"];
  const cuisines = [
    "indian",
    "south-indian",
    "north-indian",
    "asian",
    "italian",
    "cafe",
    "maharashtrian",
    "mediterranean",
  ];
  const outlets = await db.outlet.findMany({
    where: { status: "LIVE" },
    select: { slug: true, city: { select: { slug: true } } },
    take: 500,
    orderBy: { ratingCount: "desc" },
  });
  return [
    { url: base, changeFrequency: "daily", priority: 1 },
    ...cities.map((city) => ({
      url: `${base}/${city}/restaurants`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    ...cuisines.flatMap((cuisine) =>
      cities.map((city) => ({
        url: `${base}/cuisine/${cuisine}?city=${city}`,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
    ),
    ...outlets.map((outlet) => ({
      url: `${base}/restaurants/${outlet.city.slug}/${outlet.slug}`,
      changeFrequency: "daily" as const,
      priority: 0.7,
    })),
  ];
}
