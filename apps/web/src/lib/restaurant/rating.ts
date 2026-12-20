export type ReviewInput = {
  rating: number;
  food: number;
  service: number;
  ambience: number;
  value: number;
  createdAt: Date | string;
};

export type RatingDistributionBucket = {
  stars: 5 | 4 | 3 | 2 | 1;
  count: number;
  pct: number;
};

export type BayesianRatingSummary = {
  /** Weighted Bayesian rating rounded to 1 decimal, or null when there are no reviews. */
  rating: number | null;
  /** Raw unrounded Bayesian score for ranking comparisons. */
  rawScore: number | null;
  /** Exact total review count rendered on the page. */
  count: number;
  /** Sum of recency weights across all reviews. */
  effectiveWeight: number;
  distribution: RatingDistributionBucket[];
  subRatings: {
    food: number;
    service: number;
    ambience: number;
    value: number;
  } | null;
};

/**
 * REV-06 parameters (documented in docs/DECISIONS.md):
 * - PRIOR_MEAN (C): platform baseline average on 1..5 scale.
 * - PRIOR_WEIGHT (m): pseudo-review count smoothing small samples.
 * - HALF_LIFE_DAYS (H): exponential recency decay half-life (weight = 0.5 at 180d).
 */
export const BAYESIAN_PRIOR_MEAN = 4.0;
export const BAYESIAN_PRIOR_WEIGHT = 10;
export const RECENCY_HALF_LIFE_DAYS = 180;

const LN_2 = Math.LN2;
const MS_PER_DAY = 86_400_000;

export function recencyWeight(
  createdAt: Date | string,
  now: Date,
  halfLifeDays = RECENCY_HALF_LIFE_DAYS,
): number {
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const ageDays = Math.max(0, (now.getTime() - created.getTime()) / MS_PER_DAY);
  return Math.exp((-LN_2 * ageDays) / halfLifeDays);
}

/**
 * Compute REV-06 Bayesian average rating with exponential recency decay.
 * Pure, deterministic function given `reviews` and `now`.
 */
export function computeBayesianRating(
  reviews: readonly ReviewInput[],
  now: Date = new Date(),
  options?: {
    priorMean?: number;
    priorWeight?: number;
    halfLifeDays?: number;
  },
): BayesianRatingSummary {
  const priorMean = options?.priorMean ?? BAYESIAN_PRIOR_MEAN;
  const priorWeight = options?.priorWeight ?? BAYESIAN_PRIOR_WEIGHT;
  const halfLifeDays = options?.halfLifeDays ?? RECENCY_HALF_LIFE_DAYS;

  const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  if (reviews.length === 0) {
    return {
      rating: null,
      rawScore: null,
      count: 0,
      effectiveWeight: 0,
      distribution: ([5, 4, 3, 2, 1] as const).map((stars) => ({
        stars,
        count: 0,
        pct: 0,
      })),
      subRatings: null,
    };
  }

  let weightSum = 0;
  let weightedRatingSum = 0;
  let foodSum = 0;
  let serviceSum = 0;
  let ambienceSum = 0;
  let valueSum = 0;

  for (const review of reviews) {
    const clamped = Math.min(5, Math.max(1, Math.round(review.rating)));
    counts[clamped] = (counts[clamped] ?? 0) + 1;

    const w = recencyWeight(review.createdAt, now, halfLifeDays);
    weightSum += w;
    weightedRatingSum += w * review.rating;

    foodSum += w * review.food;
    serviceSum += w * review.service;
    ambienceSum += w * review.ambience;
    valueSum += w * review.value;
  }

  const rawScore =
    (priorWeight * priorMean + weightedRatingSum) / (priorWeight + weightSum);
  const round1 = (n: number) => Math.round(n * 10) / 10;

  return {
    rating: round1(rawScore),
    rawScore,
    count: reviews.length,
    effectiveWeight: Number(weightSum.toFixed(4)),
    distribution: ([5, 4, 3, 2, 1] as const).map((stars) => {
      const count = counts[stars] ?? 0;
      return {
        stars,
        count,
        pct: Math.round((count / reviews.length) * 100),
      };
    }),
    subRatings: {
      food: round1(foodSum / weightSum),
      service: round1(serviceSum / weightSum),
      ambience: round1(ambienceSum / weightSum),
      value: round1(valueSum / weightSum),
    },
  };
}
