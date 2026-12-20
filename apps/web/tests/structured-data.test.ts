import { describe, expect, it } from "vitest";
import { computeBayesianRating } from "../src/lib/restaurant/rating";
import { buildRestaurantJsonLd } from "../src/lib/restaurant/structured-data";

const NOW = new Date("2026-12-20T12:00:00.000Z");

describe("buildRestaurantJsonLd (RES-08)", () => {
  it("omits aggregateRating and review when there are no rendered reviews", () => {
    const ld = buildRestaurantJsonLd({
      url: "http://localhost:3000/restaurants/nagpur/nagpur-table-1",
      name: "Amber Table",
      description: "Neighborhood dining room.",
      address: "100 Market Road",
      locality: "Civil Lines",
      cityName: "Nagpur",
      stateName: "Maharashtra",
      latitude: 21.1458,
      longitude: 79.0882,
      cuisines: ["Indian"],
      images: ["/placeholders/indian.svg"],
      priceForTwoPaise: 120000,
      servicePeriods: [],
      ratingSummary: computeBayesianRating([], NOW),
      visibleReviews: [],
    });
    expect(ld["@type"]).toBe("Restaurant");
    expect(ld.aggregateRating).toBeUndefined();
    expect(ld.review).toBeUndefined();
    expect(ld.priceRange).toBe("₹₹");
  });

  it("emits aggregateRating and review matching visibly rendered data", () => {
    const reviews = [
      {
        rating: 5,
        food: 5,
        service: 5,
        ambience: 5,
        value: 5,
        body: "Warm welcome and vibrant dishes.",
        createdAt: NOW,
      },
    ];
    const summary = computeBayesianRating(reviews, NOW);
    const ld = buildRestaurantJsonLd({
      url: "http://localhost:3000/restaurants/nagpur/nagpur-table-4",
      name: "Olive Table",
      description: "Seasonal kitchen.",
      address: "103 Market Road",
      locality: "Kothrud",
      cityName: "Nagpur",
      stateName: "Maharashtra",
      latitude: 21.15,
      longitude: 79.09,
      cuisines: ["Italian"],
      images: ["/placeholders/italian.svg"],
      priceForTwoPaise: 250000,
      servicePeriods: [
        {
          name: "Dinner",
          weekdays: [0, 5, 6],
          opensAt: "19:00",
          closesAt: "23:00",
        },
      ],
      ratingSummary: summary,
      visibleReviews: reviews,
    });
    expect(ld.priceRange).toBe("₹₹₹");
    expect(ld.aggregateRating).toEqual({
      "@type": "AggregateRating",
      ratingValue: summary.rating,
      ratingCount: 1,
      bestRating: 5,
      worstRating: 1,
    });
    expect(ld.review).toEqual([
      {
        "@type": "Review",
        reviewRating: {
          "@type": "Rating",
          ratingValue: 5,
          bestRating: 5,
          worstRating: 1,
        },
        reviewBody: "Warm welcome and vibrant dishes.",
        datePublished: "2026-12-20",
      },
    ]);
  });
});
