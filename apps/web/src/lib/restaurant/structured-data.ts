import type { ServicePeriodLite } from "./hours";
import type { BayesianRatingSummary } from "./rating";

const SCHEMA_DAY_MAP: Record<number, string> = {
  0: "Sunday",
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

export function priceRangeFromPaise(priceForTwoPaise: number): string {
  if (priceForTwoPaise < 120000) return "₹";
  if (priceForTwoPaise < 250000) return "₹₹";
  return "₹₹₹";
}

export type StructuredDataInput = {
  url: string;
  name: string;
  description: string;
  address: string;
  locality: string;
  cityName: string;
  stateName: string;
  latitude: number;
  longitude: number;
  cuisines: string[];
  images: string[];
  priceForTwoPaise: number;
  servicePeriods: ServicePeriodLite[];
  ratingSummary: BayesianRatingSummary;
  /** Exact reviews visibly rendered on the initial server-rendered page. */
  visibleReviews: {
    rating: number;
    body: string;
    createdAt: Date | string;
  }[];
};

/**
 * Build schema.org Restaurant JSON-LD (RES-08).
 * AggregateRating and Review are emitted ONLY when the exact same ratings and
 * review bodies are visibly rendered on the page.
 */
export function buildRestaurantJsonLd(
  input: StructuredDataInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: input.name,
    description: input.description,
    url: input.url,
    image: input.images,
    servesCuisine: input.cuisines,
    priceRange: priceRangeFromPaise(input.priceForTwoPaise),
    address: {
      "@type": "PostalAddress",
      streetAddress: input.address,
      addressLocality: input.locality,
      addressRegion: input.stateName,
      addressCountry: "IN",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: input.latitude,
      longitude: input.longitude,
    },
    openingHoursSpecification: input.servicePeriods.map((period) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: period.weekdays
        .map((day) => SCHEMA_DAY_MAP[day])
        .filter(Boolean),
      opens: period.opensAt,
      closes: period.closesAt,
    })),
    acceptsReservations: true,
  };

  if (input.ratingSummary.rating !== null && input.ratingSummary.count > 0) {
    payload.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: input.ratingSummary.rating,
      ratingCount: input.ratingSummary.count,
      bestRating: 5,
      worstRating: 1,
    };
  }

  if (input.visibleReviews.length > 0) {
    payload.review = input.visibleReviews.map((review) => ({
      "@type": "Review",
      reviewRating: {
        "@type": "Rating",
        ratingValue: review.rating,
        bestRating: 5,
        worstRating: 1,
      },
      reviewBody: review.body,
      datePublished: (review.createdAt instanceof Date
        ? review.createdAt
        : new Date(review.createdAt)
      )
        .toISOString()
        .slice(0, 10),
    }));
  }

  return payload;
}
