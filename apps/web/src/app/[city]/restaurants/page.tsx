import type { Metadata } from "next";
import Link from "next/link";
import { searchService } from "@/lib/discovery/services";
import { RestaurantResults } from "@/components/restaurant-results";
import { SearchForm } from "@/components/search-form";

const cityNames: Record<string, string> = {
  nagpur: "Nagpur",
  pune: "Pune",
  mumbai: "Mumbai",
};
export async function generateMetadata({
  params,
}: {
  params: Promise<{ city: string }>;
}): Promise<Metadata> {
  const { city } = await params;
  const name = cityNames[city] ?? city;
  return {
    title: `Best Restaurants in ${name} | Tablr`,
    description: `Explore restaurants and book your next table in ${name}.`,
    alternates: { canonical: `/${city}/restaurants` },
  };
}

export default async function CityRestaurants({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = await params;
  const name = cityNames[city] ?? city;
  const result = await searchService.search({ city, sort: "popularity" });
  const query = new URLSearchParams({ city });
  return (
    <main className="page-shell">
      <p className="eyebrow">CITY GUIDE</p>
      <h1>Restaurants in {name}</h1>
      <p>
        Book a table at neighborhood favorites, from relaxed lunches to special
        nights out.
      </p>
      <SearchForm city={city} params={new URLSearchParams()} />
      <nav className="cuisine-links" aria-label={`Popular cuisines in ${name}`}>
        {[
          "Indian",
          "South Indian",
          "North Indian",
          "Asian",
          "Italian",
          "Cafe",
        ].map((cuisine) => (
          <Link
            key={cuisine}
            href={`/cuisine/${encodeURIComponent(cuisine.toLowerCase().replaceAll(" ", "-"))}?city=${city}`}
          >
            {cuisine}
          </Link>
        ))}
      </nav>
      <RestaurantResults result={result} query={query} />
    </main>
  );
}
