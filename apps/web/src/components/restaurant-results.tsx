import Link from "next/link";
import Image from "next/image";
import { FavoriteButton } from "./favorite-button";
import { LiveDistance } from "./live-distance";
import type { RestaurantCard, SearchPage } from "@/lib/discovery/services";
import { TrackedRestaurantLink } from "./tracked-restaurant-link";

function formatRupees(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

function timeInIst(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

function RestaurantCardView({ item }: { item: RestaurantCard }) {
  return (
    <article className="restaurant-card">
      <TrackedRestaurantLink
        href={`/restaurants/${item.city}/${item.slug}`}
        className="restaurant-photo-link"
        aria-label={`View ${item.name}`}
        outletId={item.id}
        name={item.name}
      >
        <Image
          src={item.photo}
          alt={`${item.name} dining`}
          width={360}
          height={220}
          loading="lazy"
          unoptimized
        />
      </TrackedRestaurantLink>
      <div className="restaurant-info">
        <div className="card-title-row">
          <h2>
            <TrackedRestaurantLink
              href={`/restaurants/${item.city}/${item.slug}`}
              outletId={item.id}
              name={item.name}
            >
              {item.name}
            </TrackedRestaurantLink>
          </h2>
          <FavoriteButton outletId={item.id} name={item.name} />
        </div>
        <p>
          {item.cuisines.join(", ") || "Local favorites"} · {item.locality}
        </p>
        <p>
          <span className="rating">★ {item.rating.toFixed(1)}</span> (
          {item.ratingCount.toLocaleString("en-IN")}) ·{" "}
          {formatRupees(item.priceForTwoPaise)} for two
        </p>
        <LiveDistance
          outletLat={item.latitude}
          outletLon={item.longitude}
          fallbackDistanceKm={item.distanceKm}
          fallbackLabel={item.distanceLabel}
        />
        {item.offer && <p className="offer-label">{item.offer}</p>}
        {item.nextSlots.length > 0 && (
          <div className="slot-row" aria-label="Next available times">
            {item.nextSlots.map((slot) => (
              <Link
                key={slot}
                href={`/restaurants/${item.city}/${item.slug}?slot=${encodeURIComponent(slot)}`}
              >
                {timeInIst(slot)}
              </Link>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

export function RestaurantResults({
  result,
  query,
}: {
  result: SearchPage;
  query: URLSearchParams;
}) {
  if (result.items.length === 0)
    return (
      <section className="empty-state" aria-labelledby="empty-heading">
        <h2 id="empty-heading">No tables found for these filters</h2>
        <p>Try a nearby area, a later time, or one fewer filter.</p>
        <div className="suggestion-links">
          <Link
            href={`/search?city=${query.get("city") ?? "nagpur"}&q=${encodeURIComponent(query.get("q") ?? "")}`}
          >
            Relax filters
          </Link>
          {query.get("time") && (
            <Link
              href={`/search?${new URLSearchParams({ city: query.get("city") ?? "nagpur", q: query.get("q") ?? "", date: query.get("date") ?? "", time: "20:00", partySize: query.get("partySize") ?? "2" })}`}
            >
              Try 8:00 PM
            </Link>
          )}
          <Link
            href={`/search?city=${query.get("city") === "nagpur" ? "pune" : "nagpur"}&q=${encodeURIComponent(query.get("q") ?? "")}`}
          >
            Explore a nearby city
          </Link>
        </div>
      </section>
    );
  const pages = Math.ceil(result.total / result.pageSize);
  function pageHref(page: number) {
    const params = new URLSearchParams(query);
    params.set("page", String(page));
    return `/search?${params.toString()}`;
  }
  return (
    <>
      <p className="result-count">{result.total} restaurants to explore</p>
      <div className="restaurant-grid">
        {result.items.map((item) => (
          <RestaurantCardView key={item.id} item={item} />
        ))}
      </div>
      {pages > 1 && (
        <nav className="pagination" aria-label="Search result pages">
          {result.page > 1 && (
            <Link href={pageHref(result.page - 1)}>Previous</Link>
          )}
          <span>
            Page {result.page} of {pages}
          </span>
          {result.page < pages && (
            <Link href={pageHref(result.page + 1)}>Next</Link>
          )}
        </nav>
      )}
    </>
  );
}
