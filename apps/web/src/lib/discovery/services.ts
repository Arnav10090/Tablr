import { Prisma, db } from "@tablr/db";

export type SearchInput = {
  city: string;
  q?: string;
  cuisine?: string;
  price?: "budget" | "mid" | "premium";
  rating?: number;
  distanceKm?: number;
  hasOffers?: boolean;
  amenity?: string[];
  sort?: "relevance" | "rating" | "distance" | "price" | "popularity" | "offer";
  date?: string;
  time?: string;
  partySize?: number;
  page?: number;
};

export type RestaurantCard = {
  id: string;
  name: string;
  slug: string;
  locality: string;
  priceForTwoPaise: number;
  rating: number;
  ratingCount: number;
  distanceKm: number;
  photo: string;
  cuisines: string[];
  offer: string | null;
  nextSlots: string[];
};

export type SearchPage = {
  items: RestaurantCard[];
  total: number;
  page: number;
  pageSize: 20;
};

export interface AvailabilityService {
  findAvailable(
    input: Pick<SearchInput, "city" | "date" | "time" | "partySize">,
  ): Promise<Map<string, string[]>>;
}

export interface SearchService {
  search(input: SearchInput): Promise<SearchPage>;
  autocomplete(
    city: string,
    query: string,
  ): Promise<{ label: string; kind: string }[]>;
}

const IST_OFFSET_MINUTES = 330;
function localIstToUtc(day: string, clock: string): Date {
  const [hour, minute] = clock.split(":").map(Number);
  return new Date(
    Date.parse(
      `${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
    ) -
      IST_OFFSET_MINUTES * 60_000,
  );
}

export class PostgresAvailabilityService implements AvailabilityService {
  async findAvailable(
    input: Pick<SearchInput, "city" | "date" | "time" | "partySize">,
  ): Promise<Map<string, string[]>> {
    if (!input.date || !input.partySize) return new Map();
    const from = localIstToUtc(input.date, input.time ?? "00:00");
    const to = input.time
      ? new Date(from.getTime() + 2 * 60 * 60_000)
      : localIstToUtc(input.date, "23:59");
    const dateStart = localIstToUtc(input.date, "00:00");
    const rows = await db.$queryRaw<
      { outletId: string; startsAt: Date }[]
    >(Prisma.sql`
      SELECT s."outletId", s."startsAt"
      FROM "SlotInventory" s
      JOIN "Outlet" o ON o.id = s."outletId"
      JOIN "City" c ON c.id = o."cityId"
      WHERE c.slug = ${input.city} AND o.status = 'LIVE'
        AND s."startsAt" >= ${from} AND s."startsAt" < ${to}
        AND s."onlineCap" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
        AND s."totalCovers" + s."overbookingTolerance" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
        AND NOT EXISTS (SELECT 1 FROM "BlockedDate" b WHERE b."outletId" = o.id AND b.date = ${dateStart})
      ORDER BY s."startsAt" ASC`);
    const result = new Map<string, string[]>();
    for (const row of rows) {
      const values = result.get(row.outletId) ?? [];
      if (values.length < 3) values.push(row.startsAt.toISOString());
      result.set(row.outletId, values);
    }
    return result;
  }
}

const hinglishAliases: Record<string, string> = {
  dosa: "South Indian",
  dosha: "South Indian",
  "masala dosa": "South Indian",
  idli: "South Indian",
  uttapam: "South Indian",
  biriyani: "Indian",
  biryani: "Indian",
  chole: "North Indian",
  chhole: "North Indian",
  paneer: "North Indian",
  "misal pav": "Maharashtrian",
  "vada pav": "Maharashtrian",
  poha: "Maharashtrian",
  chinese: "asian",
  "south indian": "south indian",
  "north indian": "north indian",
};

function normalizedQuery(value: string): string {
  const normalized = value.trim().toLowerCase();
  return hinglishAliases[normalized] ?? normalized;
}

const priceClauses = {
  budget: Prisma.sql`o."priceForTwoPaise" < 120000`,
  mid: Prisma.sql`o."priceForTwoPaise" >= 120000 AND o."priceForTwoPaise" < 250000`,
  premium: Prisma.sql`o."priceForTwoPaise" >= 250000`,
};

export class PostgresSearchService implements SearchService {
  constructor(
    private readonly availability: AvailabilityService = new PostgresAvailabilityService(),
  ) {}

  async search(input: SearchInput): Promise<SearchPage> {
    const page = Math.max(1, input.page ?? 1);
    const offset = (page - 1) * 20;
    const query = normalizedQuery(input.q ?? "");
    const price = input.price ? priceClauses[input.price] : Prisma.empty;
    const priceFilter = input.price ? Prisma.sql`AND ${price}` : Prisma.empty;
    const cuisine = input.cuisine
      ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "OutletCuisine" oc JOIN "Cuisine" cu ON cu.id = oc."cuisineId"
      WHERE oc."outletId" = o.id AND lower(cu.name) = lower(${input.cuisine})
    )`
      : Prisma.empty;
    const offer = input.hasOffers
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM "Offer" f WHERE f."outletId"=o.id AND f.active=true AND f."endsAt">now())`
      : Prisma.empty;
    const rating = input.rating
      ? Prisma.sql`AND o.rating >= ${input.rating}`
      : Prisma.empty;
    const cityCenter =
      input.city === "nagpur"
        ? [21.1458, 79.0882]
        : input.city === "pune"
          ? [18.5204, 73.8567]
          : [19.076, 72.8777];
    const distance = input.distanceKm
      ? Prisma.sql`AND (power(o.latitude - ${cityCenter[0]}, 2) + power((o.longitude - ${cityCenter[1]}) * 0.93, 2)) <= power(${input.distanceKm / 111}, 2)`
      : Prisma.empty;
    const amenities = input.amenity?.length
      ? Prisma.sql`AND (
      SELECT count(DISTINCT a.name) FROM "OutletAmenity" oa JOIN "Amenity" a ON a.id=oa."amenityId"
      WHERE oa."outletId"=o.id AND lower(a.name) IN (${Prisma.join(input.amenity.map((value) => value.toLowerCase()))})
    ) = ${input.amenity.length}`
      : Prisma.empty;
    const dateStart = input.date ? localIstToUtc(input.date, "00:00") : null;
    const availability =
      input.date && input.partySize
        ? Prisma.sql`AND EXISTS (
      SELECT 1 FROM "SlotInventory" av WHERE av."outletId"=o.id
      AND av."startsAt">=${localIstToUtc(input.date, input.time ?? "00:00")}
      AND av."startsAt"<${input.time ? new Date(localIstToUtc(input.date, input.time).getTime() + 2 * 60 * 60_000) : localIstToUtc(input.date, "23:59")}
      AND av."onlineCap"-av."heldCovers"-av."bookedCovers">=${input.partySize}
      AND av."totalCovers"+av."overbookingTolerance"-av."heldCovers"-av."bookedCovers">=${input.partySize}
      AND NOT EXISTS (SELECT 1 FROM "BlockedDate" b WHERE b."outletId"=o.id AND b.date=${dateStart})
    )`
        : Prisma.empty;
    const textSearch = query
      ? Prisma.sql`AND (
      to_tsvector('simple', o.name || ' ' || o.locality || ' ' || coalesce(cuisine_names.names,'')) @@ plainto_tsquery('simple', ${query})
      OR similarity(lower(o.name), lower(${query})) > 0.12
      OR similarity(lower(o.locality), lower(${query})) > 0.12
      OR similarity(lower(coalesce(cuisine_names.names,'')), lower(${query})) > 0.12
      OR EXISTS (SELECT 1 FROM "MenuPhoto" mp WHERE mp."outletId"=o.id AND (to_tsvector('simple', mp.alt) @@ plainto_tsquery('simple', ${query}) OR similarity(lower(mp.alt),lower(${query})) > 0.12))
      OR EXISTS (SELECT 1 FROM "OutletCollection" x JOIN "Collection" cl ON cl.id=x."collectionId" WHERE x."outletId"=o.id AND (to_tsvector('simple', cl.title) @@ plainto_tsquery('simple', ${query}) OR similarity(lower(cl.title),lower(${query})) > 0.12))
    )`
      : Prisma.empty;
    const order =
      input.sort === "rating"
        ? Prisma.sql`listing.rating DESC, listing."ratingCount" DESC`
        : input.sort === "price"
          ? Prisma.sql`listing."priceForTwoPaise" ASC`
          : input.sort === "popularity"
            ? Prisma.sql`listing."ratingCount" DESC`
            : input.sort === "offer"
              ? Prisma.sql`listing.offer_title DESC NULLS LAST`
              : input.sort === "distance"
                ? Prisma.sql`(power(listing.latitude - CASE listing.city_slug WHEN 'nagpur' THEN 21.1458 WHEN 'pune' THEN 18.5204 ELSE 19.076 END, 2) + power(listing.longitude - CASE listing.city_slug WHEN 'nagpur' THEN 79.0882 WHEN 'pune' THEN 73.8567 ELSE 72.8777 END, 2)) ASC`
                : Prisma.sql`listing.relevance DESC, listing.rating DESC`;
    const baseQuery = Prisma.sql`
      WITH listing AS (
        SELECT o.*, c.slug AS city_slug, p.url AS photo_url, cuisine_names.names AS cuisine_names,
          (SELECT f.title FROM "Offer" f WHERE f."outletId"=o.id AND f.active=true AND f."endsAt">now() ORDER BY f."percentOff" DESC NULLS LAST LIMIT 1) AS offer_title,
          CASE WHEN ${query} = '' THEN 0::real ELSE greatest(similarity(lower(o.name),lower(${query})), similarity(lower(o.locality),lower(${query})), similarity(lower(coalesce(cuisine_names.names,'')),lower(${query}))) END AS relevance,
          round((sqrt(power(o.latitude - CASE c.slug WHEN 'nagpur' THEN 21.1458 WHEN 'pune' THEN 18.5204 ELSE 19.076 END, 2) + power((o.longitude - CASE c.slug WHEN 'nagpur' THEN 79.0882 WHEN 'pune' THEN 73.8567 ELSE 72.8777 END) * 0.93, 2)) * 111)::numeric, 1)::float AS distance_km
        FROM "Outlet" o
        JOIN "City" c ON c.id=o."cityId"
        LEFT JOIN LATERAL (SELECT url FROM "Photo" WHERE "outletId"=o.id ORDER BY "sortOrder" LIMIT 1) p ON true
        LEFT JOIN LATERAL (SELECT string_agg(cu.name, ', ' ORDER BY cu.name) AS names FROM "OutletCuisine" oc JOIN "Cuisine" cu ON cu.id=oc."cuisineId" WHERE oc."outletId"=o.id) cuisine_names ON true
        WHERE c.slug=${input.city} AND o.status='LIVE'
        ${textSearch} ${cuisine} ${priceFilter} ${offer} ${rating} ${distance} ${amenities} ${availability}
      )
      SELECT listing.id, listing.name, listing.slug, listing.locality, listing."priceForTwoPaise", listing.rating::float AS rating, listing.distance_km AS "distanceKm",
        listing."ratingCount", coalesce(listing.photo_url,'/placeholders/dining.svg') AS photo,
        string_to_array(coalesce(listing.cuisine_names,''), ', ') AS cuisines, listing.offer_title AS offer,
        count(*) OVER()::int AS total
      FROM listing ORDER BY ${order} LIMIT 20 OFFSET ${offset}`;
    const [rows, slots] = await Promise.all([
      db.$queryRaw<(Omit<RestaurantCard, "nextSlots"> & { total: number })[]>(
        baseQuery,
      ),
      this.availability.findAvailable(input),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        locality: row.locality,
        priceForTwoPaise: row.priceForTwoPaise,
        rating: row.rating,
        ratingCount: row.ratingCount,
        distanceKm: row.distanceKm,
        photo: row.photo,
        cuisines: row.cuisines,
        offer: row.offer,
        nextSlots: slots.get(row.id) ?? [],
      })),
      total: rows[0]?.total ?? 0,
      page,
      pageSize: 20,
    };
  }

  async autocomplete(
    city: string,
    queryText: string,
  ): Promise<{ label: string; kind: string }[]> {
    const query = normalizedQuery(queryText);
    if (!query) return [];
    return db.$queryRaw<{ label: string; kind: string }[]>(Prisma.sql`
      (SELECT o.name AS label, 'restaurant' AS kind, similarity(lower(o.name),lower(${query})) AS score
       FROM "Outlet" o JOIN "City" c ON c.id=o."cityId" WHERE c.slug=${city} AND o.status='LIVE'
       AND (o.name % ${query} OR o.name ILIKE ${`%${query}%`}) ORDER BY score DESC LIMIT 6)
      UNION ALL
      (SELECT cu.name AS label, 'cuisine' AS kind, similarity(lower(cu.name),lower(${query})) AS score
       FROM "Cuisine" cu WHERE cu.name % ${query} OR cu.name ILIKE ${`%${query}%`} ORDER BY score DESC LIMIT 4)
      UNION ALL
      (SELECT o.locality AS label, 'locality' AS kind, similarity(lower(o.locality),lower(${query})) AS score
       FROM "Outlet" o JOIN "City" c ON c.id=o."cityId" WHERE c.slug=${city} AND o.status='LIVE'
       AND (lower(o.locality) % lower(${query}) OR o.locality ILIKE ${`%${query}%`}) GROUP BY o.locality ORDER BY score DESC LIMIT 4)
      UNION ALL
      (SELECT dish.label, 'dish' AS kind, similarity(lower(dish.label),lower(${query})) AS score
       FROM "MenuPhoto" mp JOIN "Outlet" o ON o.id=mp."outletId" JOIN "City" c ON c.id=o."cityId",
       LATERAL unnest(string_to_array(mp.alt, ', ')) AS dish(label)
       WHERE c.slug=${city} AND o.status='LIVE' AND (lower(dish.label) % lower(${query}) OR dish.label ILIKE ${`%${query}%`})
       GROUP BY dish.label ORDER BY score DESC LIMIT 4)
      UNION ALL
      (SELECT cl.title AS label, 'collection' AS kind, similarity(lower(cl.title),lower(${query})) AS score
       FROM "Collection" cl JOIN "City" c ON c.id=cl."cityId" WHERE c.slug=${city}
       AND (lower(cl.title) % lower(${query}) OR cl.title ILIKE ${`%${query}%`}) ORDER BY score DESC LIMIT 4)
      ORDER BY score DESC LIMIT 8`);
  }
}

export const searchService: SearchService = new PostgresSearchService();
