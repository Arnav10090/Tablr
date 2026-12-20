"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import type { BayesianRatingSummary } from "@/lib/restaurant/rating";

export type ReviewItem = {
  id: string;
  rating: number;
  food: number;
  service: number;
  ambience: number;
  value: number;
  body: string;
  photos: string[];
  createdAt: string;
};

type FilterKey = "all" | "5" | "4" | "low" | "photos";

function formatDateIst(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export function ReviewsSection({
  ratingSummary,
  reviews,
}: {
  ratingSummary: BayesianRatingSummary;
  reviews: ReviewItem[];
}) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const filtered = useMemo(() => {
    switch (filter) {
      case "5":
        return reviews.filter((r) => r.rating === 5);
      case "4":
        return reviews.filter((r) => r.rating === 4);
      case "low":
        return reviews.filter((r) => r.rating <= 3);
      case "photos":
        return reviews.filter((r) => r.photos.length > 0);
      default:
        return reviews;
    }
  }, [filter, reviews]);

  const photoCount = reviews.filter((r) => r.photos.length > 0).length;

  return (
    <section aria-labelledby="reviews-heading" className="res-section">
      <div className="res-section-head">
        <h2 id="reviews-heading">Reviews & ratings</h2>
        <span className="muted-text">
          {ratingSummary.count}{" "}
          {ratingSummary.count === 1 ? "review" : "reviews"}
        </span>
      </div>

      {ratingSummary.count === 0 ? (
        <p className="muted-text">
          No verified visit reviews yet. Be the first to review after dining.
        </p>
      ) : (
        <>
          <div className="res-reviews-summary">
            <div className="res-rating-score-card">
              <strong className="res-rating-big">
                {ratingSummary.rating?.toFixed(1)}
              </strong>
              <span>out of 5</span>
              <small className="muted-text">
                Recency-weighted Bayesian rating
              </small>
            </div>
            <div className="res-distribution" aria-label="Rating distribution">
              {ratingSummary.distribution.map((bucket) => (
                <div key={bucket.stars} className="res-dist-row">
                  <span>{bucket.stars}★</span>
                  <div className="res-dist-track" aria-hidden="true">
                    <div
                      className="res-dist-fill"
                      style={{ width: `${bucket.pct}%` }}
                    />
                  </div>
                  <span>{bucket.count}</span>
                </div>
              ))}
            </div>
          </div>

          {ratingSummary.subRatings && (
            <div className="res-subratings" aria-label="Sub-ratings">
              <span>Food {ratingSummary.subRatings.food.toFixed(1)}</span>
              <span>Service {ratingSummary.subRatings.service.toFixed(1)}</span>
              <span>
                Ambience {ratingSummary.subRatings.ambience.toFixed(1)}
              </span>
              <span>Value {ratingSummary.subRatings.value.toFixed(1)}</span>
            </div>
          )}

          <div
            className="res-review-filters"
            role="group"
            aria-label="Filter reviews"
          >
            {(
              [
                ["all", `All (${reviews.length})`],
                ["5", "5 stars"],
                ["4", "4 stars"],
                ["low", "3 stars & below"],
                ["photos", `With photos (${photoCount})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={
                  filter === key ? "res-chip res-chip-active" : "res-chip"
                }
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <p className="muted-text">No reviews match this filter.</p>
          ) : (
            <div className="res-review-list">
              {filtered.map((review) => (
                <article key={review.id} className="res-review-card">
                  <div className="res-review-head">
                    <span className="rating">★ {review.rating}.0</span>
                    <span className="muted-text">
                      {formatDateIst(review.createdAt)}
                    </span>
                  </div>
                  <p>{review.body}</p>
                  <p className="muted-text res-review-sub">
                    Food {review.food} · Service {review.service} · Ambience{" "}
                    {review.ambience} · Value {review.value}
                  </p>
                  {review.photos.length > 0 && (
                    <div className="res-review-photos">
                      {review.photos.map((url, idx) => (
                        <Image
                          key={`${review.id}-${url}-${idx}`}
                          src={url}
                          alt={`Guest photo ${idx + 1} from review`}
                          width={140}
                          height={96}
                          loading="lazy"
                          unoptimized
                        />
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
