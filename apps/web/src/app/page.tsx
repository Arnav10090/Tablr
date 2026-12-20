import Link from "next/link";
import Image from "next/image";
import { SearchAutocomplete } from "@/components/search-autocomplete";
import { searchService } from "@/lib/discovery/services";
import { db } from "@tablr/db";

export const dynamic = "force-dynamic";

export default async function Home() {
  const trending = await searchService.search({
    city: "nagpur",
    sort: "popularity",
    page: 1,
  });
  const [collections, offers] = await Promise.all([
    db.collection.findMany({
      where: { city: { slug: "nagpur" } },
      include: { _count: { select: { outlets: true } } },
      take: 3,
    }),
    db.offer.findMany({
      where: {
        active: true,
        endsAt: { gt: new Date() },
        outlet: { city: { slug: "nagpur" }, status: "LIVE" },
      },
      include: { outlet: true },
      take: 3,
      orderBy: { percentOff: "desc" },
    }),
  ]);
  return (
    <main className="home-shell">
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <strong style={{ color: "var(--brand)", fontSize: 28 }}>Tablr</strong>
        <Link href="/nagpur/restaurants">Explore restaurants</Link>
      </header>
      <section id="discover" style={{ padding: "5rem 0 3rem" }}>
        <p style={{ color: "var(--brand)", fontWeight: 700 }}>
          GOOD FOOD, GOOD PLANS
        </p>
        <h1
          style={{
            fontSize: "clamp(2.5rem, 7vw, 5rem)",
            lineHeight: 1.05,
            maxWidth: 760,
          }}
        >
          Make room for a great meal.
        </h1>
        <p>Find a table at the places you’ll love.</p>
        <form action="/search" className="home-search">
          <label>
            City
            <select name="city" defaultValue="nagpur">
              <option value="nagpur">Nagpur</option>
              <option value="pune">Pune</option>
              <option value="mumbai">Mumbai</option>
            </select>
          </label>
          <SearchAutocomplete city="nagpur" />
          <button className="primary-button">Search</button>
        </form>
      </section>
      <section className="occasion-shortcuts" aria-label="Plan by occasion">
        {[
          ["Date night", "/search?city=nagpur&cuisine=Italian"],
          ["Family lunch", "/search?city=nagpur&amenity=Family+friendly"],
          ["Rooftop", "/search?city=nagpur&amenity=Outdoor+seating"],
          ["Live music", "/search?city=nagpur&amenity=Live+music"],
        ].map(([label, q]) => (
          <Link key={label} href={q}>
            {label}
          </Link>
        ))}
      </section>
      <section className="home-cards">
        <article>
          <h2>Good to see you again</h2>
          <p>Your upcoming bookings will appear here.</p>
          <Link href="/search?city=nagpur">Find a table</Link>
        </article>
        <article>
          <h2>Recently viewed</h2>
          <p>Places you visit will be easy to find here.</p>
          <Link href="/nagpur/restaurants">Browse Nagpur</Link>
        </article>
      </section>
      <section className="home-trending">
        <div>
          <p className="eyebrow">TRENDING NEAR YOU</p>
          <h2>Nagpur favorites</h2>
          <Link href="/nagpur/restaurants">See all restaurants</Link>
        </div>
        <div className="trending-links">
          {trending.items.slice(0, 4).map((place) => (
            <Link key={place.id} href={`/restaurant/${place.slug}`}>
              <Image
                src={place.photo}
                alt=""
                width={120}
                height={80}
                loading="lazy"
                unoptimized
              />
              <span>{place.name}</span>
              <small>
                {place.locality} · ★ {place.rating.toFixed(1)}
              </small>
            </Link>
          ))}
        </div>
      </section>
      <section className="collection-links">
        <h2>Curated for you</h2>
        {collections.map((collection) => (
          <Link key={collection.id} href={`/collections/${collection.slug}`}>
            {collection.title} · {collection._count.outlets} places
          </Link>
        ))}
      </section>
      <section className="collection-links">
        <h2>Top offers</h2>
        {offers.map((offer) => (
          <Link key={offer.id} href={`/restaurant/${offer.outlet.slug}`}>
            {offer.title} · {offer.outlet.name}
          </Link>
        ))}
      </section>
      <section className="collection-links">
        <h2>Explore by cuisine</h2>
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
            href={`/cuisine/${cuisine.toLowerCase().replaceAll(" ", "-")}?city=nagpur`}
          >
            {cuisine}
          </Link>
        ))}
      </section>
    </main>
  );
}
