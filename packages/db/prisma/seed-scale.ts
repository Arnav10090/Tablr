import { PrismaClient } from "@prisma/client";
import { pathToFileURL } from "node:url";

const prisma = new PrismaClient();

const SCALE_OUTLETS_PER_CITY = 500;
const SCALE_DAYS = 90;

const CITIES = [
  {
    name: "Nagpur",
    slug: "nagpur",
    state: "Maharashtra",
    lat: 21.1458,
    lon: 79.0882,
    localities: [
      "Civil Lines",
      "Dharampeth",
      "Ramdaspeth",
      "Sadar",
      "Sitabuldi",
      "Manish Nagar",
    ],
  },
  {
    name: "Pune",
    slug: "pune",
    state: "Maharashtra",
    lat: 18.5204,
    lon: 73.8567,
    localities: [
      "Koregaon Park",
      "Kothrud",
      "Baner",
      "Viman Nagar",
      "Shivajinagar",
      "Aundh",
    ],
  },
  {
    name: "Mumbai",
    slug: "mumbai",
    state: "Maharashtra",
    lat: 19.076,
    lon: 72.8777,
    localities: [
      "Bandra",
      "Fort",
      "Andheri West",
      "Lower Parel",
      "Juhu",
      "Colaba",
    ],
  },
  {
    name: "Bengaluru",
    slug: "bengaluru",
    state: "Karnataka",
    lat: 12.9716,
    lon: 77.5946,
    localities: [
      "Indiranagar",
      "Koramangala",
      "Whitefield",
      "Jayanagar",
      "MG Road",
      "HSR Layout",
    ],
  },
  {
    name: "Delhi NCR",
    slug: "delhi-ncr",
    state: "Delhi",
    lat: 28.6139,
    lon: 77.209,
    localities: [
      "Connaught Place",
      "Hauz Khas",
      "Cyber Hub",
      "Khan Market",
      "Saket",
      "Sector 18 Noida",
    ],
  },
  {
    name: "Hyderabad",
    slug: "hyderabad",
    state: "Telangana",
    lat: 17.385,
    lon: 78.4867,
    localities: [
      "Jubilee Hills",
      "Banjara Hills",
      "Gachibowli",
      "Madhapur",
      "Begumpet",
      "Hitech City",
    ],
  },
  {
    name: "Chennai",
    slug: "chennai",
    state: "Tamil Nadu",
    lat: 13.0827,
    lon: 80.2707,
    localities: [
      "T. Nagar",
      "Adyar",
      "Anna Nagar",
      "Velachery",
      "Nungambakkam",
      "Besant Nagar",
    ],
  },
  {
    name: "Kolkata",
    slug: "kolkata",
    state: "West Bengal",
    lat: 22.5726,
    lon: 88.3639,
    localities: [
      "Park Street",
      "Salt Lake",
      "Ballygunge",
      "New Town",
      "Gariahat",
      "Alipore",
    ],
  },
] as const;

const NAME_A = [
  "Amber",
  "Copper",
  "Saffron",
  "Olive",
  "Juniper",
  "Cedar",
  "Mango",
  "Monsoon",
  "Pepper",
  "Coriander",
  "Terracotta",
  "Banyan",
  "Marigold",
  "Cardamom",
  "Basil",
  "Tamarind",
  "Cinnamon",
  "Sandalwood",
  "Indigo",
  "Vermilion",
];

const NAME_B = [
  "Table",
  "Kitchen",
  "Courtyard",
  "Supper Club",
  "House",
  "Social",
  "Room",
  "Terrace",
  "Dining Co.",
  "Tiffin",
  "Garden",
  "Bistro",
  "Veranda",
  "Pantry",
  "Canteen",
  "Grill",
  "Hearth",
  "Atelier",
  "Lounge",
  "Brasserie",
  "Pavilion",
  "Corner",
  "Parlor",
  "Cellar",
  "Conservatory",
];

const CUISINES = [
  "Indian",
  "Asian",
  "Italian",
  "Cafe",
  "Maharashtrian",
  "Mediterranean",
  "North Indian",
  "South Indian",
] as const;

const SAMPLE_DISHES: Record<string, string> = {
  Indian: "paneer tikka, biryani, chole bhature",
  Asian: "hakka noodles, manchurian, fried rice",
  Italian: "pizza, pasta, risotto",
  Cafe: "coffee, sandwich, cake",
  Maharashtrian: "misal pav, vada pav, poha",
  Mediterranean: "hummus, falafel, pita",
  "North Indian": "paneer tikka, butter chicken, chole bhature",
  "South Indian": "dosa, idli, uttapam",
};

const AMENITIES = [
  "Family friendly",
  "Outdoor seating",
  "Wheelchair accessible",
  "Parking",
  "Pure veg",
  "Pet friendly",
  "Live music",
  "Private dining",
] as const;

const COLLECTION_TITLES = [
  "Weeknight favorites",
  "A little celebration",
  "Easy family lunches",
] as const;

const REVIEW_BODIES = [
  "A lovely meal and warm service.",
  "Great flavors and a relaxed evening.",
  "Thoughtful menu with something for everyone.",
] as const;

function istTodayKey(date: Date = new Date()): string {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index % items.length];
  if (item === undefined) {
    throw new Error(`Scale seed fixture missing at index ${index}.`);
  }
  return item;
}

export async function seedScaleDatabase(
  db: PrismaClient = prisma,
  options?: { outletsPerCity?: number; days?: number },
): Promise<void> {
  const outletsPerCity = options?.outletsPerCity ?? SCALE_OUTLETS_PER_CITY;
  const days = options?.days ?? SCALE_DAYS;
  const startDate = istTodayKey();
  const offerStart = new Date();
  const offerEnd = new Date(offerStart.getTime() + 90 * 86_400_000);

  const startedAt = Date.now();
  process.stdout.write(
    `Starting scale seed: ${CITIES.length} cities × ${outletsPerCity} outlets (${CITIES.length * outletsPerCity} total), ${days} days inventory...\n`,
  );

  const cuisineRows = await Promise.all(
    CUISINES.map((name) =>
      db.cuisine.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  );
  const amenityRows = await Promise.all(
    AMENITIES.map((name) =>
      db.amenity.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  );

  let totalSlotsInserted = 0;

  for (const [cityIndex, cityDef] of CITIES.entries()) {
    const city = await db.city.upsert({
      where: { slug: cityDef.slug },
      update: {},
      create: { name: cityDef.name, slug: cityDef.slug, state: cityDef.state },
    });

    const collectionRows = await Promise.all(
      COLLECTION_TITLES.map((title, idx) =>
        db.collection.upsert({
          where: { slug: `${city.slug}-${idx + 1}` },
          update: {},
          create: {
            cityId: city.id,
            slug: `${city.slug}-${idx + 1}`,
            title,
            description: `A handpicked set of welcoming places in ${city.name}.`,
          },
        }),
      ),
    );

    const restaurantsData = [];
    const restaurantSlugs: string[] = [];
    for (let i = 0; i < outletsPerCity; i += 1) {
      const slug = `scale-${city.slug}-r-${i + 1}`;
      restaurantSlugs.push(slug);
      const name = `${itemAt(NAME_A, i + cityIndex)} ${itemAt(NAME_B, Math.floor(i / NAME_A.length) + cityIndex)}`;
      restaurantsData.push({
        name,
        slug,
        description: `A welcoming neighborhood dining room serving seasonal favorites in ${city.name}.`,
      });
    }
    await db.restaurant.createMany({
      data: restaurantsData,
      skipDuplicates: true,
    });
    const restaurantMap = new Map(
      (
        await db.restaurant.findMany({
          where: { slug: { in: restaurantSlugs } },
          select: { id: true, slug: true },
        })
      ).map((r) => [r.slug, r.id]),
    );

    const outletsData = [];
    const outletSlugs: string[] = [];
    for (let i = 0; i < outletsPerCity; i += 1) {
      const rSlug = restaurantSlugs[i];
      const restaurantId = rSlug ? restaurantMap.get(rSlug) : undefined;
      if (!restaurantId) {
        throw new Error(`Missing restaurant id for slug ${String(rSlug)}`);
      }
      const slug = `scale-${city.slug}-outlet-${i + 1}`;
      outletSlugs.push(slug);
      const name = `${itemAt(NAME_A, i + cityIndex)} ${itemAt(NAME_B, Math.floor(i / NAME_A.length) + cityIndex)}`;
      const latOffset = (((i * 17) % 100) - 50) * 0.0022;
      const lonOffset = (((i * 23) % 100) - 50) * 0.0022;
      outletsData.push({
        restaurantId,
        cityId: city.id,
        name,
        slug,
        address: `${10 + i} Market Road, ${city.name}`,
        locality: itemAt(cityDef.localities, i),
        latitude: Number((cityDef.lat + latOffset).toFixed(6)),
        longitude: Number((cityDef.lon + lonOffset).toFixed(6)),
        fssaiNumber: `115${String(20260000000000 + cityIndex * 10000 + i).slice(0, 11)}`,
        priceForTwoPaise: itemAt([80000, 120000, 180000, 250000, 320000], i),
        rating: Number((3.6 + (i % 15) / 10).toFixed(1)),
        ratingCount: 15 + ((i * 13) % 850),
        instantConfirmation: i % 4 !== 0,
      });
    }
    await db.outlet.createMany({ data: outletsData, skipDuplicates: true });

    const outlets = await db.outlet.findMany({
      where: { slug: { in: outletSlugs } },
      select: { id: true, slug: true, name: true, instantConfirmation: true },
    });
    const outletBySlug = new Map(outlets.map((o) => [o.slug, o]));

    const outletCuisines = [];
    const outletAmenities = [];
    const outletCollections = [];
    const photos = [];
    const menuPhotos = [];
    const servicePeriods = [];
    const tables = [];
    const offers = [];
    const reviews = [];

    for (let i = 0; i < outletsPerCity; i += 1) {
      const slug = outletSlugs[i];
      const outlet = slug ? outletBySlug.get(slug) : undefined;
      if (!outlet) {
        throw new Error(`Missing outlet for slug ${String(slug)}`);
      }
      const primaryCuisine = itemAt(cuisineRows, i + cityIndex);
      const secondaryCuisine = itemAt(cuisineRows, i + cityIndex + 3);
      const cuisineSlug = primaryCuisine.name
        .toLowerCase()
        .replaceAll(" ", "-");

      outletCuisines.push(
        { outletId: outlet.id, cuisineId: primaryCuisine.id },
        { outletId: outlet.id, cuisineId: secondaryCuisine.id },
      );

      for (const a of amenityRows.slice(0, 3 + (i % 4))) {
        outletAmenities.push({ outletId: outlet.id, amenityId: a.id });
      }

      outletCollections.push({
        outletId: outlet.id,
        collectionId: itemAt(collectionRows, i).id,
      });

      for (let p = 0; p < 5; p += 1) {
        photos.push({
          outletId: outlet.id,
          url: `/placeholders/${cuisineSlug}.svg`,
          alt: `${outlet.name} ${primaryCuisine.name} photo ${p + 1}`,
          sortOrder: p,
        });
      }

      menuPhotos.push({
        outletId: outlet.id,
        url: `/placeholders/${cuisineSlug}.svg`,
        alt: SAMPLE_DISHES[primaryCuisine.name] ?? "local specialties",
      });

      servicePeriods.push(
        {
          outletId: outlet.id,
          name: "Lunch",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          opensAt: "12:00",
          closesAt: "15:00",
          intervalMinutes: 30,
          turnMinutes: 90,
        },
        {
          outletId: outlet.id,
          name: "Dinner",
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          opensAt: "19:00",
          closesAt: "23:00",
          intervalMinutes: 30,
          turnMinutes: 105,
        },
      );

      const capacities = [2, 2, 4, 4, 4, 6, 6, 8];
      for (const [n, capacity] of capacities.entries()) {
        tables.push({
          outletId: outlet.id,
          name: `T${n + 1}`,
          capacity,
          section: n < 5 ? "Indoor" : "Outdoor",
          combinable: n >= 5,
        });
      }

      const percentOff = 10 + (i % 4) * 5;
      offers.push({
        outletId: outlet.id,
        title: `${percentOff}% off the food bill`,
        terms:
          "Valid on food only. Not combinable with other offers. Show your booking at the venue.",
        type: "BILL_PERCENT" as const,
        percentOff,
        minimumSpendPaise: 50000,
        maximumDiscountPaise: 75000,
        startsAt: offerStart,
        endsAt: offerEnd,
      });

      for (const [n, body] of REVIEW_BODIES.entries()) {
        reviews.push({
          outletId: outlet.id,
          rating: 4 + (n % 2),
          food: 4,
          service: 4,
          ambience: 5,
          value: 4,
          body,
        });
      }
    }

    await db.outletCuisine.createMany({
      data: outletCuisines,
      skipDuplicates: true,
    });
    await db.outletAmenity.createMany({
      data: outletAmenities,
      skipDuplicates: true,
    });
    await db.outletCollection.createMany({
      data: outletCollections,
      skipDuplicates: true,
    });
    await db.photo.createMany({ data: photos, skipDuplicates: true });
    await db.menuPhoto.createMany({ data: menuPhotos, skipDuplicates: true });
    await db.servicePeriod.createMany({
      data: servicePeriods,
      skipDuplicates: true,
    });
    await db.diningTable.createMany({ data: tables, skipDuplicates: true });
    await db.offer.createMany({ data: offers, skipDuplicates: true });
    await db.review.createMany({ data: reviews, skipDuplicates: true });

    // Generate 90 days of lunch (12:00-14:30 IST) + dinner (19:00-22:30 IST) slots in PostgreSQL
    // for maximum throughput and exact idempotency.
    const slotCount = await db.$executeRaw`
      WITH target_outlets AS (
        SELECT id, "instantConfirmation"
        FROM "Outlet"
        WHERE "cityId" = ${city.id} AND slug LIKE ${`scale-${city.slug}-outlet-%`}
      ),
      days AS (
        SELECT generate_series(0, (${days - 1})::int) AS day_offset
      ),
      slot_times AS (
        SELECT unnest(ARRAY[
          '12:00', '12:30', '13:00', '13:30', '14:00', '14:30',
          '19:00', '19:30', '20:00', '20:30', '21:00', '21:30', '22:00', '22:30'
        ]) AS clock_ist
      )
      INSERT INTO "SlotInventory" (
        id, "outletId", "startsAt", "totalCovers", "heldCovers", "bookedCovers",
        "onlineCap", "overbookingTolerance", mode
      )
      SELECT
        md5(o.id || ':' || d.day_offset::text || ':' || st.clock_ist),
        o.id,
        ((${startDate}::date + d.day_offset::int) + st.clock_ist::time - interval '5 hours 30 minutes') AT TIME ZONE 'UTC',
        36,
        0,
        0,
        28,
        0,
        CASE WHEN o."instantConfirmation" THEN 'INSTANT'::"BookingMode" ELSE 'REQUEST'::"BookingMode" END
      FROM target_outlets o
      CROSS JOIN days d
      CROSS JOIN slot_times st
      ON CONFLICT ("outletId", "startsAt") DO NOTHING
    `;
    totalSlotsInserted += Number(slotCount);

    process.stdout.write(
      `  [${cityIndex + 1}/${CITIES.length}] ${city.name}: ${outlets.length} outlets, +${slotCount} new slots\n`,
    );
  }

  // Refresh planner statistics so EXPLAIN / k6 reflect the scale dataset accurately.
  await db.$executeRawUnsafe("ANALYZE;");

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  process.stdout.write(
    `Scale seed complete in ${elapsedSec}s: ${CITIES.length} cities, ${CITIES.length * outletsPerCity} scale outlets, ${totalSlotsInserted} new slots inserted.\n`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  seedScaleDatabase().finally(() => prisma.$disconnect());
}
