import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SearchForm } from "@/components/search-form";
import { RestaurantResults } from "@/components/restaurant-results";
import {
  formatCoordForUrl,
  sanitizeCoordinatesForUrl,
} from "@/lib/discovery/geo";
import { searchService, type SearchInput } from "@/lib/discovery/services";

type Query = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Query>;
}): Promise<Metadata> {
  const params = await searchParams;
  const city = first(params.city) ?? "nagpur";
  const hasFilters = Object.keys(params).some(
    (key) => !["city", "q"].includes(key),
  );
  return {
    title: `Restaurants in ${city[0]?.toUpperCase()}${city.slice(1)} | Tablr`,
    robots: hasFilters
      ? { index: false, follow: true }
      : { index: true, follow: true },
    alternates: { canonical: `/search?city=${encodeURIComponent(city)}` },
  };
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw))
    for (const item of Array.isArray(value) ? value : value ? [value] : [])
      params.append(key, item);
  const query = Object.fromEntries(params.entries()) as Record<string, string>;
  const rawLat = query.lat;
  const rawLon = query.lon;
  if (rawLat !== undefined || rawLon !== undefined) {
    const coarse = sanitizeCoordinatesForUrl(
      rawLat ? Number(rawLat) : undefined,
      rawLon ? Number(rawLon) : undefined,
    );
    const nextParams = new URLSearchParams(params);
    if (!coarse) {
      nextParams.delete("lat");
      nextParams.delete("lon");
      redirect(`/search?${nextParams.toString()}`);
    }
    const roundedLat = formatCoordForUrl(coarse.lat);
    const roundedLon = formatCoordForUrl(coarse.lon);
    if (rawLat !== roundedLat || rawLon !== roundedLon) {
      nextParams.set("lat", roundedLat);
      nextParams.set("lon", roundedLon);
      redirect(`/search?${nextParams.toString()}`);
    }
  }
  const input: SearchInput = {
    city: query.city ?? "nagpur",
    q: query.q,
    cuisine: query.cuisine,
    price:
      query.price === "budget" ||
      query.price === "mid" ||
      query.price === "premium"
        ? query.price
        : undefined,
    rating: query.rating ? Number(query.rating) : undefined,
    distanceKm: query.distanceKm ? Number(query.distanceKm) : undefined,
    lat: query.lat ? Number(query.lat) : undefined,
    lon: query.lon ? Number(query.lon) : undefined,
    locality: query.locality || undefined,
    hasOffers: query.hasOffers === "true",
    amenity: params.getAll("amenity"),
    sort: [
      "relevance",
      "rating",
      "distance",
      "price",
      "popularity",
      "offer",
    ].includes(query.sort ?? "")
      ? (query.sort as SearchInput["sort"])
      : "relevance",
    date: query.date,
    time: query.time,
    partySize: query.partySize ? Number(query.partySize) : undefined,
    page: query.page ? Number(query.page) : 1,
  };
  const result = await searchService.search(input);
  return (
    <main className="page-shell">
      <header className="page-heading">
        <p className="eyebrow">TABLR · DISCOVER</p>
        <h1>
          Restaurants in {input.city[0]?.toUpperCase()}
          {input.city.slice(1)}
        </h1>
        <p>Find a place that fits the plan and book a table.</p>
      </header>
      <SearchForm city={input.city} params={params} />
      <RestaurantResults result={result} query={params} />
    </main>
  );
}
