"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AvailabilityResponseBody } from "@/lib/restaurant/availability";
import { formatIstTime } from "@/lib/restaurant/hours";

type OfferOption = {
  id: string;
  title: string;
};

export function BookingWidget({
  outletId,
  citySlug,
  outletSlug,
  restaurantName,
  maxPartySize,
  initialDate,
  initialPartySize,
  initialAvailability,
  offers,
  preferredSlotIso,
}: {
  outletId: string;
  citySlug: string;
  outletSlug: string;
  restaurantName: string;
  maxPartySize: number;
  initialDate: string;
  initialPartySize: number;
  initialAvailability: AvailabilityResponseBody | null;
  offers: OfferOption[];
  preferredSlotIso?: string;
}) {
  const [date, setDate] = useState(initialDate);
  const [partySize, setPartySize] = useState(initialPartySize);
  const [selectedOfferId, setSelectedOfferId] = useState(offers[0]?.id ?? "");
  const [availability, setAvailability] =
    useState<AvailabilityResponseBody | null>(initialAvailability);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sheetCloseRef = useRef<HTMLButtonElement | null>(null);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(
      `/api/v1/restaurants/${encodeURIComponent(outletId)}/availability?date=${encodeURIComponent(date)}&partySize=${partySize}`,
      {
        cache: "no-store",
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Could not load live availability.");
        }
        return (await response.json()) as AvailabilityResponseBody;
      })
      .then((data) => {
        setAvailability(data);
        setLoading(false);
      })
      .catch((fetchError: unknown) => {
        if (
          fetchError instanceof DOMException &&
          fetchError.name === "AbortError"
        ) {
          return;
        }
        setError(
          "Live availability is temporarily unavailable. Retry shortly.",
        );
        setLoading(false);
      });

    return () => controller.abort();
  }, [outletId, date, partySize]);

  useEffect(() => {
    if (!sheetOpen) return;
    sheetCloseRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setSheetOpen(false);
        sheetTriggerRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sheetOpen]);

  function checkoutHref(slotIso: string, mode: "INSTANT" | "REQUEST"): string {
    const params = new URLSearchParams({
      city: citySlug,
      slug: outletSlug,
      outletId,
      slot: slotIso,
      partySize: String(partySize),
      mode,
    });
    if (selectedOfferId) params.set("offerId", selectedOfferId);
    return `/checkout?${params.toString()}`;
  }

  function renderFormContents(idPrefix: string) {
    return (
      <div className="bw-body">
        <div className="bw-controls">
          <label htmlFor={`${idPrefix}-date`}>
            Date
            <input
              id={`${idPrefix}-date`}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label htmlFor={`${idPrefix}-guests`}>
            Guests
            <select
              id={`${idPrefix}-guests`}
              value={partySize}
              onChange={(event) => setPartySize(Number(event.target.value))}
            >
              {Array.from({ length: maxPartySize }, (_, index) => {
                const count = index + 1;
                return (
                  <option key={count} value={count}>
                    {count} {count === 1 ? "guest" : "guests"}
                  </option>
                );
              })}
            </select>
          </label>
        </div>

        {offers.length > 0 && (
          <label htmlFor={`${idPrefix}-offer`} className="bw-offer-select">
            Offer
            <select
              id={`${idPrefix}-offer`}
              value={selectedOfferId}
              onChange={(event) => setSelectedOfferId(event.target.value)}
            >
              <option value="">No offer</option>
              {offers.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.title}
                </option>
              ))}
            </select>
          </label>
        )}

        <p className="muted-text bw-window-note">
          Live inventory · Book up to {availability?.bookingWindowDays ?? 30}{" "}
          days ahead (closes {availability?.bookingCutoffMinutes ?? 60} min
          before slot)
        </p>

        {loading && (
          <p role="status" className="bw-status">
            Checking live tables…
          </p>
        )}
        {error && (
          <p role="alert" className="bw-alert">
            {error}
          </p>
        )}

        {!loading && !error && availability && (
          <>
            {availability.slots.length > 0 ? (
              <div
                className="bw-slots"
                role="group"
                aria-label="Available booking slots in IST"
              >
                {availability.slots.map((slot) => {
                  const isPreferred = preferredSlotIso === slot.startsAt;
                  return (
                    <Link
                      key={slot.startsAt}
                      href={checkoutHref(slot.startsAt, slot.mode)}
                      className={
                        isPreferred ? "bw-slot bw-slot-preferred" : "bw-slot"
                      }
                    >
                      <span className="bw-slot-time">
                        {formatIstTime(slot.startsAt)}
                      </span>
                      <span
                        className={
                          slot.mode === "INSTANT"
                            ? "bw-slot-mode bw-mode-instant"
                            : "bw-slot-mode bw-mode-request"
                        }
                      >
                        {slot.mode === "INSTANT" ? "Instant" : "Request"}
                      </span>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="bw-empty" role="status">
                <p>{availability.message ?? "No slots available."}</p>
                {availability.alternatives.length > 0 && (
                  <div className="bw-alternatives">
                    <span className="muted-text">Try an open date:</span>
                    <div className="bw-alt-list">
                      {availability.alternatives.map((alt) => (
                        <button
                          key={alt.date}
                          type="button"
                          className="secondary-button"
                          onClick={() => setDate(alt.date)}
                        >
                          {alt.label} ({alt.slotCount})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <aside
        className="bw-desktop-card"
        aria-label={`Book a table at ${restaurantName}`}
      >
        <h2>Book a table</h2>
        {renderFormContents("bw-desk")}
      </aside>

      <div className="bw-mobile-bar">
        <div className="bw-mobile-summary">
          <strong>Book a table</strong>
          <span>
            {availability?.slots.length
              ? `${availability.slots.length} live slots`
              : "Check dates"}
          </span>
        </div>
        <button
          ref={sheetTriggerRef}
          type="button"
          className="primary-button"
          aria-expanded={sheetOpen}
          aria-controls="booking-bottom-sheet"
          onClick={() => setSheetOpen(true)}
        >
          Reserve
        </button>
      </div>

      {sheetOpen && (
        <div className="res-modal-backdrop bw-sheet-backdrop">
          <button
            type="button"
            className="res-modal-scrim"
            tabIndex={-1}
            aria-label="Close booking sheet"
            onClick={() => {
              setSheetOpen(false);
              sheetTriggerRef.current?.focus();
            }}
          />
          <div
            id="booking-bottom-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Book a table at ${restaurantName}`}
            className="bw-sheet-panel"
          >
            <div className="res-modal-header">
              <h2>Book a table</h2>
              <button
                ref={sheetCloseRef}
                type="button"
                className="secondary-button"
                onClick={() => {
                  setSheetOpen(false);
                  sheetTriggerRef.current?.focus();
                }}
              >
                Close
              </button>
            </div>
            {renderFormContents("bw-mob")}
          </div>
        </div>
      )}
    </>
  );
}
