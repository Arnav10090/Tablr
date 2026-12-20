import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SearchForm } from "@/components/search-form";
import { RestaurantResults } from "@/components/restaurant-results";
import { searchService } from "@/lib/discovery/services";

const cuisines: Record<string, string> = {
  indian: "Indian",
  "south-indian": "South Indian",
  "north-indian": "North Indian",
  asian: "Asian",
  italian: "Italian",
  cafe: "Cafe",
  maharashtrian: "Maharashtrian",
  mediterranean: "Mediterranean",
};
type Props = {
  params: Promise<{ cuisine: string }>;
  searchParams: Promise<{ city?: string }>;
};
export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { cuisine } = await params;
  const { city = "nagpur" } = await searchParams;
  const label = cuisines[cuisine];
  return {
    title: `${label ?? "Cuisine"} Restaurants in ${city} | Tablr`,
    description: `Explore ${label ?? "local"} restaurants and book a table in ${city}.`,
    alternates: { canonical: `/cuisine/${cuisine}?city=${city}` },
  };
}

export default async function CuisinePage({ params, searchParams }: Props) {
  const { cuisine } = await params;
  const { city = "nagpur" } = await searchParams;
  const label = cuisines[cuisine];
  if (!label) notFound();
  const result = await searchService.search({
    city,
    cuisine: label,
    sort: "relevance",
  });
  return (
    <main className="page-shell">
      <p className="eyebrow">CUISINE GUIDE</p>
      <h1>
        {label} restaurants in {city[0]?.toUpperCase()}
        {city.slice(1)}
      </h1>
      <p>Find your next favorite table.</p>
      <SearchForm
        city={city}
        params={new URLSearchParams({ cuisine: label })}
      />
      <RestaurantResults
        result={result}
        query={new URLSearchParams({ city, cuisine: label })}
      />
    </main>
  );
}
