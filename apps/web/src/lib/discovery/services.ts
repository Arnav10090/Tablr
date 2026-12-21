import { Prisma, db } from "@tablr/db";
import { env } from "@tablr/config";
import { resolveSelectedPoint, roundCoordForSharing } from "./geo";
import {
  createDefaultSearchCache,
  type CacheStatus,
  type SearchResultCache,
} from "./search-cache";

export type SearchInput = {
  city: string;
  q?: string;
  cuisine?: string;
  price?: "budget" | "mid" | "premium";
  rating?: number;
  distanceKm?: number;
  lat?: number;
  lon?: number;
  locality?: string;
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
  city: string;
  name: string;
  slug: string;
  locality: string;
  priceForTwoPaise: number;
  rating: number;
  ratingCount: number;
  distanceKm: number | null;
  distanceLabel: string | null;
  /** Public venue coordinates (never user coordinates) for in-memory client distance. */
  latitude?: number;
  longitude?: number;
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

export type LiveSlotDetail = {
  startsAt: string;
  mode: "INSTANT" | "REQUEST";
  availableCovers: number;
};

export type AlternativeDate = {
  date: string;
  slotCount: number;
};

export interface AvailabilityService {
  findAvailable(
    input: Pick<SearchInput, "city" | "date" | "time" | "partySize"> & {
      outletIds?: string[];
    },
  ): Promise<Map<string, string[]>>;
  /**
   * Always reads live PostgreSQL inventory with no shared cache.
   * Used by the restaurant page slot widget (M3) and checkout (M4/M5).
   */
  findLiveSlotsForOutlet(input: {
    outletId: string;
    date: string;
    partySize: number;
  }): Promise<string[]>;
  findLiveSlotDetailsForOutlet(input: {
    outletId: string;
    date: string;
    partySize: number;
    cutoffMinutes?: number;
    now?: Date;
  }): Promise<LiveSlotDetail[]>;
  findAlternativeDatesForOutlet(input: {
    outletId: string;
    partySize: number;
    excludeDate: string;
    windowDays: number;
    cutoffMinutes?: number;
    limit?: number;
    now?: Date;
  }): Promise<AlternativeDate[]>;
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

const AUTOCOMPLETE_CACHE_TTL_MS = 15_000;
const AUTOCOMPLETE_CACHE_MAX = 500;
const autocompleteCache = new Map<
  string,
  { expiresAt: number; value: { label: string; kind: string }[] }
>();

export class PostgresAvailabilityService implements AvailabilityService {
  async findAvailable(
    input: Pick<SearchInput, "city" | "date" | "time" | "partySize"> & {
      outletIds?: string[];
    },
  ): Promise<Map<string, string[]>> {
    if (!input.date || !input.partySize) return new Map();
    if (input.outletIds && input.outletIds.length === 0) return new Map();
    const from = localIstToUtc(input.date, input.time ?? "00:00");
    const to = input.time
      ? new Date(from.getTime() + 2 * 60 * 60_000)
      : localIstToUtc(input.date, "23:59");
    const dateStart = localIstToUtc(input.date, "00:00");
    const outletFilter = input.outletIds
      ? Prisma.sql`AND o.id IN (${Prisma.join(input.outletIds)})`
      : Prisma.empty;
    const rows = await db.$queryRaw<
      { outletId: string; startsAt: Date }[]
    >(Prisma.sql`
      SELECT ranked."outletId", ranked."startsAt"
      FROM (
        SELECT s."outletId", s."startsAt",
          ROW_NUMBER() OVER (PARTITION BY s."outletId" ORDER BY s."startsAt" ASC) AS rn
        FROM "SlotInventory" s
        JOIN "Outlet" o ON o.id = s."outletId"
        JOIN "City" c ON c.id = o."cityId"
        WHERE c.slug = ${input.city} AND o.status = 'LIVE'
          ${outletFilter}
          AND s."startsAt" >= ${from} AND s."startsAt" < ${to}
          AND s."isBlocked" = false AND s."isStopSell" = false
          AND s."onlineCap" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
          AND s."totalCovers" + s."overbookingTolerance" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
          AND NOT EXISTS (SELECT 1 FROM "BlockedDate" b WHERE b."outletId" = o.id AND b.date = ${dateStart})
      ) ranked
      WHERE ranked.rn <= 3
      ORDER BY ranked."outletId", ranked."startsAt" ASC`);
    const result = new Map<string, string[]>();
    for (const row of rows) {
      const values = result.get(row.outletId) ?? [];
      values.push(row.startsAt.toISOString());
      result.set(row.outletId, values);
    }
    return result;
  }

  async findLiveSlotsForOutlet(input: {
    outletId: string;
    date: string;
    partySize: number;
  }): Promise<string[]> {
    const details = await this.findLiveSlotDetailsForOutlet(input);
    return details.map((slot) => slot.startsAt);
  }

  async findLiveSlotDetailsForOutlet(input: {
    outletId: string;
    date: string;
    partySize: number;
    cutoffMinutes?: number;
    now?: Date;
  }): Promise<LiveSlotDetail[]> {
    const from = localIstToUtc(input.date, "00:00");
    const to = localIstToUtc(input.date, "23:59");
    const cutoffFloor =
      typeof input.cutoffMinutes === "number"
        ? new Date(
            (input.now ?? new Date()).getTime() + input.cutoffMinutes * 60_000,
          )
        : null;
    const effectiveFrom =
      cutoffFloor && cutoffFloor > from ? cutoffFloor : from;
    const rows = await db.$queryRaw<
      { startsAt: Date; mode: "INSTANT" | "REQUEST"; availableCovers: number }[]
    >(Prisma.sql`
      SELECT
        s."startsAt",
        s.mode,
        LEAST(
          s."onlineCap" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers",
          s."totalCovers" + s."overbookingTolerance" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers"
        )::int AS "availableCovers"
      FROM "SlotInventory" s
      JOIN "Outlet" o ON o.id = s."outletId"
      LEFT JOIN LATERAL (
        SELECT SUM(h.covers)::int AS expired_held
        FROM "SlotHold" h
        WHERE h."inventoryId" = s.id
          AND h."status" = 'ACTIVE'
          AND h."expiresAt" <= timezone('UTC', now())::timestamp(3)
      ) eh ON true
      WHERE s."outletId" = ${input.outletId}
        AND o.status = 'LIVE'
        AND s."startsAt" >= ${effectiveFrom} AND s."startsAt" <= ${to}
        AND s."isBlocked" = false AND s."isStopSell" = false
        AND s."onlineCap" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers" >= ${input.partySize}
        AND s."totalCovers" + s."overbookingTolerance" - (s."heldCovers" - COALESCE(eh.expired_held, 0)) - s."bookedCovers" >= ${input.partySize}
        AND NOT EXISTS (
          SELECT 1 FROM "BlockedDate" b
          WHERE b."outletId" = o.id AND b.date = ${from}
        )
      ORDER BY s."startsAt" ASC`);
    return rows.map((row) => ({
      startsAt: row.startsAt.toISOString(),
      mode: row.mode,
      availableCovers: row.availableCovers,
    }));
  }

  async findAlternativeDatesForOutlet(input: {
    outletId: string;
    partySize: number;
    excludeDate: string;
    windowDays: number;
    cutoffMinutes?: number;
    limit?: number;
    now?: Date;
  }): Promise<AlternativeDate[]> {
    const now = input.now ?? new Date();
    const cutoffMinutes = input.cutoffMinutes ?? 60;
    const windowDays = Math.min(90, Math.max(1, input.windowDays));
    const cutoffFloor = new Date(now.getTime() + cutoffMinutes * 60_000);
    const windowEnd = new Date(now.getTime() + windowDays * 86_400_000);
    const excludeStart = localIstToUtc(input.excludeDate, "00:00");
    const excludeEnd = new Date(excludeStart.getTime() + 86_400_000);
    const limit = input.limit ?? 4;

    const rows = await db.$queryRaw<{ istDate: string; slotCount: number }[]>(
      Prisma.sql`
      SELECT
        to_char(s."startsAt" + interval '330 minutes', 'YYYY-MM-DD') AS "istDate",
        count(*)::int AS "slotCount"
      FROM "SlotInventory" s
      JOIN "Outlet" o ON o.id = s."outletId"
      WHERE s."outletId" = ${input.outletId}
        AND o.status = 'LIVE'
        AND s."startsAt" >= ${cutoffFloor}
        AND s."startsAt" <= ${windowEnd}
        AND NOT (s."startsAt" >= ${excludeStart} AND s."startsAt" < ${excludeEnd})
        AND s."isBlocked" = false AND s."isStopSell" = false
        AND s."onlineCap" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
        AND s."totalCovers" + s."overbookingTolerance" - s."heldCovers" - s."bookedCovers" >= ${input.partySize}
        AND NOT EXISTS (
          SELECT 1 FROM "BlockedDate" b
          WHERE b."outletId" = o.id
            AND b.date = ((date_trunc('day', s."startsAt" + interval '330 minutes')) - interval '330 minutes')
        )
      GROUP BY 1
      ORDER BY 1 ASC
      LIMIT ${limit}`,
    );
    return rows.map((row) => ({
      date: row.istDate,
      slotCount: row.slotCount,
    }));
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
    private readonly cache: SearchResultCache = createDefaultSearchCache(),
  ) {}

  async search(input: SearchInput): Promise<SearchPage> {
    const { page } = await this.searchWithCacheStatus(input);
    return page;
  }

  async searchWithCacheStatus(
    input: SearchInput,
  ): Promise<{ page: SearchPage; cacheStatus: CacheStatus }> {
    return this.cache.getOrLoad(input, () => this.searchUncached(input));
  }

  private async searchUncached(input: SearchInput): Promise<SearchPage> {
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
    const selectedPoint = resolveSelectedPoint({
      city: input.city,
      // Round incoming coordinates to 2 decimals (~1 km) before SQL Haversine so
      // shared cache entries never encode or leak a user's precise location.
      lat:
        typeof input.lat === "number"
          ? roundCoordForSharing(input.lat)
          : undefined,
      lon:
        typeof input.lon === "number"
          ? roundCoordForSharing(input.lon)
          : undefined,
      locality: input.locality,
    });
    const haversineExpr = selectedPoint
      ? Prisma.sql`(6371 * 2 * asin(sqrt(least(1.0,
          power(sin(radians((o.latitude::float8 - ${selectedPoint.lat}) / 2)), 2) +
          cos(radians(${selectedPoint.lat})) * cos(radians(o.latitude::float8)) *
          power(sin(radians((o.longitude::float8 - ${selectedPoint.lon}) / 2)), 2)
        ))))`
      : null;
    const distanceSelect = haversineExpr
      ? Prisma.sql`${haversineExpr} AS distance_km_raw`
      : Prisma.sql`NULL::float8 AS distance_km_raw`;
    const distance =
      haversineExpr && input.distanceKm
        ? Prisma.sql`AND ${haversineExpr} <= ${input.distanceKm}`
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
      AND av."isBlocked"=false AND av."isStopSell"=false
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
        ? Prisma.sql`listing.rating DESC, listing."ratingCount" DESC, listing.id ASC`
        : input.sort === "price"
          ? Prisma.sql`listing."priceForTwoPaise" ASC, listing.id ASC`
          : input.sort === "popularity"
            ? Prisma.sql`listing."ratingCount" DESC, listing.id ASC`
            : input.sort === "offer"
              ? Prisma.sql`listing.offer_title DESC NULLS LAST, listing.id ASC`
              : input.sort === "distance"
                ? selectedPoint
                  ? Prisma.sql`listing.distance_km_raw ASC NULLS LAST, listing.rating DESC, listing.id ASC`
                  : Prisma.sql`listing.rating DESC, listing."ratingCount" DESC, listing.id ASC`
                : Prisma.sql`listing.relevance DESC, listing.rating DESC, listing.id ASC`;
    const offerSelect =
      input.sort === "offer"
        ? Prisma.sql`(SELECT f.title FROM "Offer" f WHERE f."outletId"=o.id AND f.active=true AND f."endsAt">now() ORDER BY f."percentOff" DESC NULLS LAST LIMIT 1) AS offer_title,`
        : Prisma.sql`NULL::text AS offer_title,`;
    const cuisineLateral = Prisma.sql`LEFT JOIN LATERAL (SELECT string_agg(cu.name, ', ' ORDER BY cu.name) AS names FROM "OutletCuisine" oc JOIN "Cuisine" cu ON cu.id=oc."cuisineId" WHERE oc."outletId"=o.id) cuisine_names ON true`;
    const baseQuery = Prisma.sql`
      WITH listing AS (
        SELECT o.id, c.slug AS city_slug, o.name, o.slug, o.locality, o."priceForTwoPaise", o.rating,
          o.latitude, o.longitude, o."ratingCount",
          ${offerSelect}
          ${query ? Prisma.sql`greatest(similarity(lower(o.name),lower(${query})), similarity(lower(o.locality),lower(${query})), similarity(lower(coalesce(cuisine_names.names,'')),lower(${query})))` : Prisma.sql`0::real`} AS relevance,
          ${distanceSelect}
        FROM "Outlet" o
        JOIN "City" c ON c.id=o."cityId"
        ${query ? cuisineLateral : Prisma.empty}
        WHERE c.slug=${input.city} AND o.status='LIVE'
        ${textSearch} ${cuisine} ${priceFilter} ${offer} ${rating} ${distance} ${amenities} ${availability}
      ),
      page AS (
        SELECT listing.*, count(*) OVER()::int AS total
        FROM listing
        ORDER BY ${order}
        LIMIT 20 OFFSET ${offset}
      )
      SELECT page.id, page.city_slug AS city, page.name, page.slug, page.locality, page."priceForTwoPaise", page.rating::float AS rating,
        page.latitude::float8 AS latitude, page.longitude::float8 AS longitude,
        CASE WHEN page.distance_km_raw IS NULL THEN NULL ELSE round(page.distance_km_raw::numeric, 1)::float END AS "distanceKm",
        page."ratingCount", coalesce(p.url,'/placeholders/dining.svg') AS photo,
        string_to_array(coalesce(cu_names.names,''), ', ') AS cuisines,
        coalesce(page.offer_title, (SELECT f.title FROM "Offer" f WHERE f."outletId"=page.id AND f.active=true AND f."endsAt">now() ORDER BY f."percentOff" DESC NULLS LAST LIMIT 1)) AS offer,
        page.total
      FROM page
      LEFT JOIN LATERAL (SELECT url FROM "Photo" WHERE "outletId"=page.id ORDER BY "sortOrder" LIMIT 1) p ON true
      LEFT JOIN LATERAL (SELECT string_agg(cu.name, ', ' ORDER BY cu.name) AS names FROM "OutletCuisine" oc JOIN "Cuisine" cu ON cu.id=oc."cuisineId" WHERE oc."outletId"=page.id) cu_names ON true
      ORDER BY ${
        input.sort === "rating"
          ? Prisma.sql`page.rating DESC, page."ratingCount" DESC, page.id ASC`
          : input.sort === "price"
            ? Prisma.sql`page."priceForTwoPaise" ASC, page.id ASC`
            : input.sort === "popularity"
              ? Prisma.sql`page."ratingCount" DESC, page.id ASC`
              : input.sort === "offer"
                ? Prisma.sql`page.offer_title DESC NULLS LAST, page.id ASC`
                : input.sort === "distance"
                  ? selectedPoint
                    ? Prisma.sql`page.distance_km_raw ASC NULLS LAST, page.rating DESC, page.id ASC`
                    : Prisma.sql`page.rating DESC, page."ratingCount" DESC, page.id ASC`
                  : Prisma.sql`page.relevance DESC, page.rating DESC, page.id ASC`
      }`;
    const rows = await db.$queryRaw<
      (Omit<RestaurantCard, "nextSlots" | "distanceLabel"> & {
        total: number;
      })[]
    >(baseQuery);
    const outletIds = rows.map((row) => row.id);
    const slots =
      input.date && input.partySize && outletIds.length > 0
        ? await this.availability.findAvailable({ ...input, outletIds })
        : new Map<string, string[]>();
    return {
      items: rows.map((row) => ({
        id: row.id,
        city: row.city,
        name: row.name,
        slug: row.slug,
        locality: row.locality,
        priceForTwoPaise: row.priceForTwoPaise,
        rating: row.rating,
        ratingCount: row.ratingCount,
        distanceKm: row.distanceKm,
        distanceLabel: selectedPoint ? selectedPoint.label : null,
        latitude: row.latitude,
        longitude: row.longitude,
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
    const { results } = await this.autocompleteWithCacheStatus(city, queryText);
    return results;
  }

  async autocompleteWithCacheStatus(
    city: string,
    queryText: string,
  ): Promise<{
    results: { label: string; kind: string }[];
    cacheStatus: CacheStatus;
  }> {
    const query = normalizedQuery(queryText);
    if (!query) return { results: [], cacheStatus: "MISS" };
    const cacheDisabled = this.cache.isDisabled() || env.DISABLE_SEARCH_CACHE;
    const cacheKey = `${city.toLowerCase()}:${query}`;
    const now = Date.now();
    if (!cacheDisabled) {
      const cached = autocompleteCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return { results: cached.value, cacheStatus: "HIT" };
      }
    }
    const results = await db.$queryRaw<{ label: string; kind: string }[]>(
      Prisma.sql`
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
      ORDER BY score DESC LIMIT 8`,
    );
    if (cacheDisabled) {
      return { results, cacheStatus: "BYPASS" };
    }
    if (autocompleteCache.size >= AUTOCOMPLETE_CACHE_MAX) {
      const oldestKey = autocompleteCache.keys().next().value;
      if (oldestKey !== undefined) autocompleteCache.delete(oldestKey);
    }
    autocompleteCache.set(cacheKey, {
      expiresAt: now + AUTOCOMPLETE_CACHE_TTL_MS,
      value: results,
    });
    return { results, cacheStatus: "MISS" };
  }
}

export const availabilityService: AvailabilityService =
  new PostgresAvailabilityService();
export const searchService: SearchService = new PostgresSearchService(
  availabilityService,
);
export const cachedSearchService = searchService as PostgresSearchService;
