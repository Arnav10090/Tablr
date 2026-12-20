import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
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
  ];
}
