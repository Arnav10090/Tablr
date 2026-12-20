import { PrismaClient } from "@prisma/client";
import { generateInventoryWindow } from "./slot-inventory-generator.js";
import { pathToFileURL } from "node:url";

const prisma = new PrismaClient();
const cities = [
  { name: "Nagpur", slug: "nagpur", state: "Maharashtra" },
  { name: "Pune", slug: "pune", state: "Maharashtra" },
  { name: "Mumbai", slug: "mumbai", state: "Maharashtra" },
];
const nameA = [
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
];
const nameB = [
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
];
const cuisines = [
  "Indian",
  "Asian",
  "Italian",
  "Cafe",
  "Maharashtrian",
  "Mediterranean",
  "North Indian",
  "South Indian",
];
const sampleDishes: Record<string, string> = {
  Indian: "paneer tikka, biryani, chole bhature",
  Asian: "hakka noodles, manchurian, fried rice",
  Italian: "pizza, pasta, risotto",
  Cafe: "coffee, sandwich, cake",
  Maharashtrian: "misal pav, vada pav, poha",
  Mediterranean: "hummus, falafel, pita",
  "North Indian": "paneer tikka, butter chicken, chole bhature",
  "South Indian": "dosa, idli, uttapam",
};
const amenities = [
  "Family friendly",
  "Outdoor seating",
  "Wheelchair accessible",
  "Parking",
  "Pure veg",
  "Pet friendly",
  "Live music",
  "Private dining",
];

const IST_OFFSET_MINUTES = 330;
function istDayStartUtc(daysAhead: number): Date {
  const shifted = new Date(
    Date.now() + (daysAhead * 86_400 + IST_OFFSET_MINUTES * 60) * 1000,
  );
  const dateKey = shifted.toISOString().slice(0, 10);
  return new Date(
    Date.parse(`${dateKey}T00:00:00.000Z`) - IST_OFFSET_MINUTES * 60_000,
  );
}

function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined)
    throw new Error(`Seed fixture missing at index ${index}.`);
  return item;
}

export async function seedDatabase(db: PrismaClient = prisma): Promise<void> {
  const cityRows = await Promise.all(
    cities.map((city) =>
      db.city.upsert({ where: { slug: city.slug }, update: {}, create: city }),
    ),
  );
  const cuisineRows = await Promise.all(
    cuisines.map((name) =>
      db.cuisine.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  );
  const amenityRows = await Promise.all(
    amenities.map((name) =>
      db.amenity.upsert({ where: { name }, update: {}, create: { name } }),
    ),
  );
  const collectionTitles = [
    "Weeknight favorites",
    "A little celebration",
    "Easy family lunches",
  ];
  const collectionRows = await Promise.all(
    cityRows.flatMap((city) =>
      collectionTitles.map((title, index) =>
        db.collection.upsert({
          where: { slug: `${city.slug}-${index + 1}` },
          update: {},
          create: {
            cityId: city.id,
            slug: `${city.slug}-${index + 1}`,
            title,
            description: `A handpicked set of welcoming places in ${city.name}.`,
          },
        }),
      ),
    ),
  );
  for (let i = 0; i < 60; i += 1) {
    const city = itemAt(cityRows, i % cityRows.length);
    const restaurantName = `${itemAt(nameA, i % nameA.length)} ${itemAt(nameB, Math.floor(i / nameA.length))}`;
    const restaurant = await db.restaurant.upsert({
      where: { slug: `table-${i + 1}` },
      update: {},
      create: {
        name: restaurantName,
        slug: `table-${i + 1}`,
        description: `A welcoming neighborhood dining room serving seasonal favorites in ${city.name}.`,
      },
    });
    const latBase =
      city.slug === "nagpur"
        ? 21.1458
        : city.slug === "pune"
          ? 18.5204
          : 19.076;
    const lonBase =
      city.slug === "nagpur"
        ? 79.0882
        : city.slug === "pune"
          ? 73.8567
          : 72.8777;
    const isPremiumDeposit = i % 4 === 3;
    const isLowHonorOutlet = i % 10 === 4;
    const outlet = await db.outlet.upsert({
      where: { slug: `${city.slug}-table-${i + 1}` },
      update: {
        honorRatePct: isLowHonorOutlet ? 94.5 : 99.2,
        bookingCutoffMinutes: 60,
        bookingWindowDays: 30,
        depositPaisePerGuest: isPremiumDeposit ? 25000 : 0,
        dressCode: isPremiumDeposit ? "Smart casual" : "Casual",
        childrenPolicy: "Children welcome; high chairs available on request.",
        outsideFoodAllowed: false,
        cancellationPolicy: isPremiumDeposit
          ? "Full refund if cancelled 24+ hours before the slot; 50% refund inside 24 hours; no refund for no-shows."
          : "Free cancellation up to 2 hours before your reservation.",
      },
      create: {
        restaurantId: restaurant.id,
        cityId: city.id,
        name: restaurantName,
        slug: `${city.slug}-table-${i + 1}`,
        address: `${100 + i} Market Road, ${city.name}`,
        locality: itemAt(
          [
            "Civil Lines",
            "Dharampeth",
            "Koregaon Park",
            "Kothrud",
            "Bandra",
            "Fort",
          ],
          i % 6,
        ),
        latitude: latBase + (i % 20) * 0.002,
        longitude: lonBase + (i % 17) * 0.002,
        fssaiNumber: `115${String(20260000000000 + i).slice(0, 11)}`,
        priceForTwoPaise: itemAt([80000, 120000, 180000, 250000], i % 4),
        rating: 4.1 + (i % 9) / 10,
        ratingCount: 22 + i * 3,
        instantConfirmation: i % 4 !== 0,
        honorRatePct: isLowHonorOutlet ? 94.5 : 99.2,
        bookingCutoffMinutes: 60,
        bookingWindowDays: 30,
        depositPaisePerGuest: isPremiumDeposit ? 25000 : 0,
        dressCode: isPremiumDeposit ? "Smart casual" : "Casual",
        childrenPolicy: "Children welcome; high chairs available on request.",
        outsideFoodAllowed: false,
        cancellationPolicy: isPremiumDeposit
          ? "Full refund if cancelled 24+ hours before the slot; 50% refund inside 24 hours; no refund for no-shows."
          : "Free cancellation up to 2 hours before your reservation.",
      },
    });
    const cuisineName = itemAt(cuisines, i % cuisines.length);
    const cuisineSlug = cuisineName.toLowerCase().replaceAll(" ", "-");
    await db.outletCuisine.createMany({
      data: [
        itemAt(cuisineRows, i % cuisineRows.length),
        itemAt(cuisineRows, (i + 3) % cuisineRows.length),
      ].map((c) => ({ outletId: outlet.id, cuisineId: c.id })),
      skipDuplicates: true,
    });
    await db.outletAmenity.createMany({
      data: amenityRows
        .slice(0, 3 + (i % 4))
        .map((a) => ({ outletId: outlet.id, amenityId: a.id })),
      skipDuplicates: true,
    });
    const cityCollection = itemAt(
      collectionRows,
      (i % cityRows.length) * collectionTitles.length +
        (i % collectionTitles.length),
    );
    await db.outletCollection.createMany({
      data: [{ outletId: outlet.id, collectionId: cityCollection.id }],
      skipDuplicates: true,
    });
    await db.photo.createMany({
      data: Array.from({ length: 5 }, (_, n) => ({
        outletId: outlet.id,
        url: `/placeholders/${cuisineSlug}.svg`,
        alt: `${restaurantName} ${cuisineName} placeholder ${n + 1}`,
        sortOrder: n,
      })),
      skipDuplicates: true,
    });
    await db.menuPhoto.upsert({
      where: { outletId: outlet.id },
      update: { alt: sampleDishes[cuisineName] ?? "local specialties" },
      create: {
        outletId: outlet.id,
        url: `/placeholders/${cuisineSlug}.svg`,
        alt: sampleDishes[cuisineName] ?? "local specialties",
      },
    });
    for (const [n, name] of ["Lunch", "Dinner"].entries())
      await db.servicePeriod.upsert({
        where: { outletId_name: { outletId: outlet.id, name } },
        update: {},
        create: {
          outletId: outlet.id,
          name,
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          opensAt: n === 0 ? "12:00" : "19:00",
          closesAt: n === 0 ? "15:00" : "23:00",
          intervalMinutes: 30,
          turnMinutes: 105,
        },
      });
    for (const [n, capacity] of [2, 2, 4, 4, 4, 6, 6, 8].entries())
      await db.diningTable.upsert({
        where: { outletId_name: { outletId: outlet.id, name: `T${n + 1}` } },
        update: {},
        create: {
          outletId: outlet.id,
          name: `T${n + 1}`,
          capacity,
          section: n < 5 ? "Indoor" : "Outdoor",
          combinable: n >= 5,
        },
      });
    if (i === 3) {
      // Deterministic closed day for nagpur-table-4 (M3 closed-day testing).
      const blockedDay = istDayStartUtc(5);
      await db.blockedDate.upsert({
        where: { outletId_date: { outletId: outlet.id, date: blockedDay } },
        update: { reason: "Closed for a scheduled private event." },
        create: {
          outletId: outlet.id,
          date: blockedDay,
          reason: "Closed for a scheduled private event.",
        },
      });
    }
    await generateInventoryWindow(db, { outletId: outlet.id, days: 30 });
    if (i === 3) {
      // Deterministic fully booked day for nagpur-table-4 (M3 no-slots testing).
      const fullDayStart = istDayStartUtc(6);
      const fullDayEnd = istDayStartUtc(7);
      await db.$executeRaw`
        UPDATE "SlotInventory"
        SET "bookedCovers" = "onlineCap"
        WHERE "outletId" = ${outlet.id}
          AND "startsAt" >= ${fullDayStart}
          AND "startsAt" < ${fullDayEnd}
          AND "heldCovers" = 0
          AND "bookedCovers" = 0
      `;
    }
    const offerStart = new Date();
    const offerEnd = new Date();
    offerEnd.setDate(offerEnd.getDate() + 90);
    await db.offer.upsert({
      where: {
        outletId_title: {
          outletId: outlet.id,
          title: `${10 + (i % 3) * 5}% off the food bill`,
        },
      },
      update: {},
      create: {
        outletId: outlet.id,
        title: `${10 + (i % 3) * 5}% off the food bill`,
        terms:
          "Valid on food only. Not combinable with other offers. Show your booking at the venue.",
        type: "BILL_PERCENT",
        percentOff: 10 + (i % 3) * 5,
        minimumSpendPaise: 50000,
        maximumDiscountPaise: 50000,
        startsAt: offerStart,
        endsAt: offerEnd,
      },
    });
    const reviewBodies = [
      "A lovely meal and warm service.",
      "Great flavors and a relaxed evening.",
      "Thoughtful menu with something for everyone.",
    ];
    const reviewRatings = [5, 4, 3];
    const reviewAgesDays = [12, 120, 310];
    await db.review.createMany({
      data: Array.from({ length: 3 }, (_, n) => ({
        outletId: outlet.id,
        rating: itemAt(reviewRatings, n),
        food: n === 2 ? 3 : 5,
        service: n === 0 ? 5 : 4,
        ambience: 5,
        value: n === 2 ? 3 : 4,
        body: itemAt(reviewBodies, n),
        photos: n === 0 ? [`/placeholders/${cuisineSlug}.svg`] : [],
        createdAt: new Date(
          Date.now() - itemAt(reviewAgesDays, n) * 86_400_000,
        ),
      })),
      skipDuplicates: true,
    });
  }
  process.stdout.write(
    "Seeded 3 cities and 60 fictional restaurant outlets with rolling sample inventory.\n",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  seedDatabase().finally(() => prisma.$disconnect());
}
