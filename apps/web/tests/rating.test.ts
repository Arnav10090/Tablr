import { describe, expect, it } from "vitest";
import {
  BAYESIAN_PRIOR_MEAN,
  BAYESIAN_PRIOR_WEIGHT,
  computeBayesianRating,
  RECENCY_HALF_LIFE_DAYS,
  recencyWeight,
} from "../src/lib/restaurant/rating";

const NOW = new Date("2026-12-20T12:00:00.000Z");

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * 86_400_000);
}

describe("computeBayesianRating (REV-06)", () => {
  it("returns null rating and zeroed distribution when there are no reviews", () => {
    const summary = computeBayesianRating([], NOW);
    expect(summary.rating).toBeNull();
    expect(summary.rawScore).toBeNull();
    expect(summary.count).toBe(0);
    expect(summary.subRatings).toBeNull();
    expect(summary.distribution).toHaveLength(5);
    expect(
      summary.distribution.every((b) => b.count === 0 && b.pct === 0),
    ).toBe(true);
  });

  it("pulls a single 5-star review strongly toward the prior mean", () => {
    const summary = computeBayesianRating(
      [
        {
          rating: 5,
          food: 5,
          service: 5,
          ambience: 5,
          value: 5,
          createdAt: NOW,
        },
      ],
      NOW,
    );
    const expected =
      (BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN + 5) /
      (BAYESIAN_PRIOR_WEIGHT + 1);
    expect(summary.rawScore).toBeCloseTo(expected, 5);
    expect(summary.rating).toBe(4.1);
    expect(summary.count).toBe(1);
  });

  it("applies exponential recency decay with a 180-day half-life", () => {
    expect(recencyWeight(NOW, NOW, RECENCY_HALF_LIFE_DAYS)).toBeCloseTo(1, 6);
    expect(
      recencyWeight(
        daysAgo(RECENCY_HALF_LIFE_DAYS),
        NOW,
        RECENCY_HALF_LIFE_DAYS,
      ),
    ).toBeCloseTo(0.5, 6);
    expect(
      recencyWeight(
        daysAgo(RECENCY_HALF_LIFE_DAYS * 2),
        NOW,
        RECENCY_HALF_LIFE_DAYS,
      ),
    ).toBeCloseTo(0.25, 6);

    const recentHigh = computeBayesianRating(
      [
        {
          rating: 5,
          food: 5,
          service: 5,
          ambience: 5,
          value: 5,
          createdAt: daysAgo(5),
        },
        {
          rating: 2,
          food: 2,
          service: 2,
          ambience: 2,
          value: 2,
          createdAt: daysAgo(360),
        },
      ],
      NOW,
    );
    const oldHigh = computeBayesianRating(
      [
        {
          rating: 5,
          food: 5,
          service: 5,
          ambience: 5,
          value: 5,
          createdAt: daysAgo(360),
        },
        {
          rating: 2,
          food: 2,
          service: 2,
          ambience: 2,
          value: 2,
          createdAt: daysAgo(5),
        },
      ],
      NOW,
    );
    expect(recentHigh.rawScore).toBeGreaterThan(oldHigh.rawScore ?? 0);
  });

  it("computes accurate distribution counts and percentages", () => {
    const summary = computeBayesianRating(
      [
        {
          rating: 5,
          food: 5,
          service: 5,
          ambience: 4,
          value: 4,
          createdAt: NOW,
        },
        {
          rating: 5,
          food: 5,
          service: 4,
          ambience: 4,
          value: 4,
          createdAt: NOW,
        },
        {
          rating: 4,
          food: 4,
          service: 4,
          ambience: 4,
          value: 4,
          createdAt: NOW,
        },
        {
          rating: 3,
          food: 3,
          service: 3,
          ambience: 3,
          value: 3,
          createdAt: NOW,
        },
      ],
      NOW,
    );
    expect(summary.distribution.find((b) => b.stars === 5)).toEqual({
      stars: 5,
      count: 2,
      pct: 50,
    });
    expect(summary.distribution.find((b) => b.stars === 4)).toEqual({
      stars: 4,
      count: 1,
      pct: 25,
    });
    expect(summary.distribution.find((b) => b.stars === 3)).toEqual({
      stars: 3,
      count: 1,
      pct: 25,
    });
    expect(summary.subRatings).toEqual({
      food: 4.3,
      service: 4,
      ambience: 3.8,
      value: 3.8,
    });
  });
});
