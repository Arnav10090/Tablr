import { db } from "@tablr/db";
import { mapProvider } from "@/lib/maps/map-provider";
import { getLiveOutletAvailability } from "./availability";
import {
  computeOpenStatusIst,
  formatIstDateKey,
  formatWeekdaySummary,
  formatClock12h,
} from "./hours";
import { computeBayesianRating } from "./rating";
import { deriveTrustBadges } from "./trust-badges";

export async function loadRestaurantPageData(input: {
  citySlug: string;
  outletSlug: string;
  date?: string;
  partySize?: number;
}) {
  const now = new Date();
  const outlet = await db.outlet.findFirst({
    where: {
      slug: input.outletSlug,
      city: { slug: input.citySlug },
      status: "LIVE",
    },
    include: {
      city: true,
      restaurant: true,
      cuisines: { include: { cuisine: true } },
      amenities: { include: { amenity: true } },
      photos: { orderBy: { sortOrder: "asc" } },
      menuPhotos: true,
      servicePeriods: { orderBy: { opensAt: "asc" } },
      blockedDates: {
        where: {
          date: {
            gte: new Date(now.getTime() - 2 * 86_400_000),
          },
        },
        orderBy: { date: "asc" },
      },
      offers: {
        where: { active: true, endsAt: { gt: now } },
        orderBy: { percentOff: "desc" },
      },
      reviews: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!outlet) return null;

  const selectedDate =
    input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date)
      ? input.date
      : formatIstDateKey(now);
  const selectedPartySize = Math.min(
    outlet.maxPartySize,
    Math.max(1, Math.floor(input.partySize ?? 2)),
  );

  // Live availability bypasses any shared cache (BK-11).
  const [availability, instantSlotCount] = await Promise.all([
    getLiveOutletAvailability(outlet.id, selectedDate, selectedPartySize, now),
    db.slotInventory.count({
      where: {
        outletId: outlet.id,
        mode: "INSTANT",
        isBlocked: false,
        isStopSell: false,
        startsAt: { gte: now },
      },
    }),
  ]);

  const blockedKeys = new Set(
    outlet.blockedDates.map((row) => formatIstDateKey(row.date)),
  );
  const openStatus = computeOpenStatusIst(
    outlet.servicePeriods,
    blockedKeys,
    now,
  );
  const ratingSummary = computeBayesianRating(outlet.reviews, now);
  const honorRatePct =
    outlet.honorRatePct !== null ? Number(outlet.honorRatePct) : null;
  const trustBadges = deriveTrustBadges({
    instantConfirmation: outlet.instantConfirmation,
    tablePromise: outlet.tablePromise,
    verified: outlet.verified,
    honorRatePct,
    hasInstantSlots: instantSlotCount > 0,
  });

  const latitude = Number(outlet.latitude);
  const longitude = Number(outlet.longitude);
  const mapView = mapProvider.buildViewModel({
    name: outlet.name,
    address: outlet.address,
    locality: outlet.locality,
    cityName: outlet.city.name,
    latitude,
    longitude,
  });

  const cuisines = outlet.cuisines.map((c) => c.cuisine.name).sort();
  const amenities = outlet.amenities.map((a) => a.amenity.name).sort();
  const highlights: string[] = [];
  if (outlet.offers.length > 0) highlights.push("Verified dining offers");
  if (amenities.includes("Outdoor seating")) highlights.push("Outdoor seating");
  if (amenities.includes("Live music")) highlights.push("Live music");
  if (amenities.includes("Pure veg")) highlights.push("Pure vegetarian");
  if (amenities.includes("Private dining")) highlights.push("Private dining");
  if (outlet.depositPaisePerGuest === 0) highlights.push("No deposit required");
  if (outlet.instantConfirmation) highlights.push("Fast table confirmation");

  const hours = outlet.servicePeriods.map((period) => ({
    id: period.id,
    name: period.name,
    weekdays: formatWeekdaySummary(period.weekdays),
    timeRange: `${formatClock12h(period.opensAt)} – ${formatClock12h(period.closesAt)} IST`,
    raw: {
      name: period.name,
      weekdays: period.weekdays,
      opensAt: period.opensAt,
      closesAt: period.closesAt,
    },
  }));

  return {
    outlet: {
      id: outlet.id,
      slug: outlet.slug,
      name: outlet.name,
      about: outlet.restaurant.description,
      address: outlet.address,
      locality: outlet.locality,
      citySlug: outlet.city.slug,
      cityName: outlet.city.name,
      stateName: outlet.city.state,
      latitude,
      longitude,
      fssaiNumber: outlet.fssaiNumber,
      priceForTwoPaise: outlet.priceForTwoPaise,
      maxPartySize: outlet.maxPartySize,
      bookingCutoffMinutes: outlet.bookingCutoffMinutes,
      bookingWindowDays: outlet.bookingWindowDays,
      depositPaisePerGuest: outlet.depositPaisePerGuest,
      dressCode: outlet.dressCode,
      childrenPolicy: outlet.childrenPolicy,
      outsideFoodAllowed: outlet.outsideFoodAllowed,
      cancellationPolicy: outlet.cancellationPolicy,
      honorRatePct,
    },
    cuisines,
    amenities,
    highlights: highlights.slice(0, 5),
    photos: outlet.photos.map((photo) => ({
      id: photo.id,
      url: photo.url,
      alt: photo.alt,
    })),
    menuPhotos: outlet.menuPhotos.map((photo) => ({
      id: photo.id,
      url: photo.url,
      alt: photo.alt,
      updatedAt: photo.updatedAt.toISOString(),
    })),
    offers: outlet.offers.map((offer) => ({
      id: offer.id,
      title: offer.title,
      terms: offer.terms,
      type: offer.type,
      percentOff: offer.percentOff,
      minimumSpendPaise: offer.minimumSpendPaise,
      maximumDiscountPaise: offer.maximumDiscountPaise,
      startsAt: offer.startsAt.toISOString(),
      endsAt: offer.endsAt.toISOString(),
    })),
    reviews: outlet.reviews.map((review) => ({
      id: review.id,
      rating: review.rating,
      food: review.food,
      service: review.service,
      ambience: review.ambience,
      value: review.value,
      body: review.body,
      photos: review.photos,
      createdAt: review.createdAt.toISOString(),
    })),
    ratingSummary,
    trustBadges,
    hours,
    openStatus,
    mapView,
    availability,
    selectedDate,
    selectedPartySize,
  };
}

export type RestaurantPageData = NonNullable<
  Awaited<ReturnType<typeof loadRestaurantPageData>>
>;
