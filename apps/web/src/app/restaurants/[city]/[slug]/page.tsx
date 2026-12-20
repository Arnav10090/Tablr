import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { env } from "@tablr/config";
import { BookingWidget } from "@/components/restaurant/booking-widget";
import { MenuViewer } from "@/components/restaurant/menu-viewer";
import { PhotoGallery } from "@/components/restaurant/photo-gallery";
import { ReviewsSection } from "@/components/restaurant/reviews-section";
import { loadRestaurantPageData } from "@/lib/restaurant/loader";
import { buildRestaurantJsonLd } from "@/lib/restaurant/structured-data";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ city: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function formatInr(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

function formatIstDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { city, slug } = await params;
  const data = await loadRestaurantPageData({
    citySlug: city,
    outletSlug: slug,
  });
  if (!data) {
    return {
      title: "Restaurant not found | Tablr",
      robots: { index: false, follow: false },
    };
  }
  const canonicalUrl = `${env.NEXT_PUBLIC_APP_URL}/restaurants/${data.outlet.citySlug}/${data.outlet.slug}`;
  const description = `${data.outlet.name} in ${data.outlet.locality}, ${data.outlet.cityName} — ${data.cuisines.join(", ")}. ${formatInr(data.outlet.priceForTwoPaise)} for two. Book a table on Tablr.`;
  const ogImages = data.photos[0]
    ? [
        {
          url: data.photos[0].url.startsWith("http")
            ? data.photos[0].url
            : `${env.NEXT_PUBLIC_APP_URL}${data.photos[0].url}`,
          alt: data.photos[0].alt,
        },
      ]
    : undefined;

  return {
    title: `${data.outlet.name}, ${data.outlet.locality}, ${data.outlet.cityName} | Tablr`,
    description,
    robots: { index: true, follow: true },
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title: `${data.outlet.name} | Tablr`,
      description,
      url: canonicalUrl,
      type: "website",
      images: ogImages,
    },
  };
}

export default async function RestaurantDetailPage({
  params,
  searchParams,
}: PageProps) {
  const [{ city, slug }, rawQuery] = await Promise.all([params, searchParams]);
  const requestedDate = firstParam(rawQuery.date);
  const requestedGuests = firstParam(rawQuery.partySize);
  const preferredSlot = firstParam(rawQuery.slot);

  const data = await loadRestaurantPageData({
    citySlug: city,
    outletSlug: slug,
    date: requestedDate,
    partySize: requestedGuests ? Number(requestedGuests) : undefined,
  });

  if (!data) notFound();

  const canonicalUrl = `${env.NEXT_PUBLIC_APP_URL}/restaurants/${data.outlet.citySlug}/${data.outlet.slug}`;
  const jsonLd = buildRestaurantJsonLd({
    url: canonicalUrl,
    name: data.outlet.name,
    description: data.outlet.about,
    address: data.outlet.address,
    locality: data.outlet.locality,
    cityName: data.outlet.cityName,
    stateName: data.outlet.stateName,
    latitude: data.outlet.latitude,
    longitude: data.outlet.longitude,
    cuisines: data.cuisines,
    images: data.photos.map((photo) =>
      photo.url.startsWith("http")
        ? photo.url
        : `${env.NEXT_PUBLIC_APP_URL}${photo.url}`,
    ),
    priceForTwoPaise: data.outlet.priceForTwoPaise,
    servicePeriods: data.hours.map((h) => h.raw),
    ratingSummary: data.ratingSummary,
    visibleReviews: data.reviews.map((review) => ({
      rating: review.rating,
      body: review.body,
      createdAt: review.createdAt,
    })),
  });

  return (
    <main className="page-shell res-page-shell">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      <nav className="res-breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/${data.outlet.citySlug}/restaurants`}>
          {data.outlet.cityName}
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{data.outlet.name}</span>
      </nav>

      <header className="res-header">
        <div className="res-title-block">
          <h1>{data.outlet.name}</h1>
          <p className="res-meta">
            {data.cuisines.join(", ") || "Local dining"} ·{" "}
            {formatInr(data.outlet.priceForTwoPaise)} for two ·{" "}
            {data.outlet.locality}, {data.outlet.cityName}
          </p>
          <div className="res-status-row">
            {data.ratingSummary.rating !== null && (
              <span className="res-rating-pill">
                ★ {data.ratingSummary.rating.toFixed(1)} (
                {data.ratingSummary.count}{" "}
                {data.ratingSummary.count === 1 ? "review" : "reviews"})
              </span>
            )}
            <span
              className={
                data.openStatus.isOpen
                  ? "res-open-pill res-open"
                  : "res-open-pill res-closed"
              }
            >
              {data.openStatus.label}
            </span>
            <span className="muted-text">{data.openStatus.detail}</span>
          </div>
          {data.trustBadges.length > 0 && (
            <ul className="res-badges" aria-label="Trust badges">
              {data.trustBadges.map((badge) => (
                <li
                  key={badge.id}
                  className="res-badge"
                  title={badge.description}
                >
                  {badge.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>

      <PhotoGallery name={data.outlet.name} photos={data.photos} />

      <div className="res-layout">
        <div className="res-main">
          <section aria-labelledby="about-heading" className="res-section">
            <h2 id="about-heading">About {data.outlet.name}</h2>
            <p>{data.outlet.about}</p>
            {data.highlights.length > 0 && (
              <div className="res-subsection">
                <h3>Highlights</h3>
                <ul className="res-pill-list">
                  {data.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {data.amenities.length > 0 && (
              <div className="res-subsection">
                <h3>Amenities</h3>
                <ul className="res-pill-list">
                  {data.amenities.map((amenity) => (
                    <li key={amenity}>{amenity}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section aria-labelledby="offers-heading" className="res-section">
            <h2 id="offers-heading">Offers</h2>
            {data.offers.length === 0 ? (
              <p className="muted-text">No active offers right now.</p>
            ) : (
              <div className="res-offer-list">
                {data.offers.map((offer) => (
                  <article key={offer.id} className="res-offer-card">
                    <h3>{offer.title}</h3>
                    <p className="res-offer-meta">
                      Min spend {formatInr(offer.minimumSpendPaise)}
                      {offer.maximumDiscountPaise !== null
                        ? ` · Max discount ${formatInr(offer.maximumDiscountPaise)}`
                        : ""}
                      {" · "}Valid until {formatIstDate(offer.endsAt)}
                    </p>
                    <p className="res-offer-terms">{offer.terms}</p>
                  </article>
                ))}
              </div>
            )}
          </section>

          <MenuViewer
            restaurantName={data.outlet.name}
            items={data.menuPhotos}
          />

          <section aria-labelledby="location-heading" className="res-section">
            <h2 id="location-heading">Hours & location</h2>
            <div className="res-location-grid">
              <div>
                <h3>Opening hours (IST)</h3>
                <ul className="res-hours-list">
                  {data.hours.map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.name}</strong> ({entry.weekdays}):{" "}
                      {entry.timeRange}
                    </li>
                  ))}
                </ul>
                <p>
                  <strong>Address:</strong> {data.outlet.address},{" "}
                  {data.outlet.locality}, {data.outlet.cityName},{" "}
                  {data.outlet.stateName}
                </p>
                <p className="muted-text">
                  <strong>FSSAI License:</strong> {data.outlet.fssaiNumber}
                </p>
              </div>
              <div className="res-map-card" aria-label="Map preview">
                <div className="res-map-placeholder">
                  <span className="res-map-pin" aria-hidden="true">
                    Map
                  </span>
                  <strong>{data.mapView.title}</strong>
                  <span className="muted-text">{data.mapView.subtitle}</span>
                  <span className="muted-text res-map-coords">
                    {data.mapView.coordinatesLabel}
                  </span>
                  {data.mapView.isPlaceholder && (
                    <small className="muted-text">
                      Static map preview (dev provider)
                    </small>
                  )}
                </div>
                <a
                  href={data.mapView.directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="secondary-button res-directions-link"
                >
                  Get directions
                </a>
              </div>
            </div>
          </section>

          <section aria-labelledby="policies-heading" className="res-section">
            <h2 id="policies-heading">Policies & house rules</h2>
            <dl className="res-policy-grid">
              <div>
                <dt>Cancellation</dt>
                <dd>{data.outlet.cancellationPolicy}</dd>
              </div>
              <div>
                <dt>Deposit</dt>
                <dd>
                  {data.outlet.depositPaisePerGuest > 0
                    ? `${formatInr(data.outlet.depositPaisePerGuest)} per guest (adjusted against final bill)`
                    : "No deposit required"}
                </dd>
              </div>
              <div>
                <dt>Dress code</dt>
                <dd>{data.outlet.dressCode}</dd>
              </div>
              <div>
                <dt>Children</dt>
                <dd>{data.outlet.childrenPolicy}</dd>
              </div>
              <div>
                <dt>Outside food</dt>
                <dd>
                  {data.outlet.outsideFoodAllowed
                    ? "Allowed with venue notice"
                    : "Not permitted"}
                </dd>
              </div>
              <div>
                <dt>Max party size online</dt>
                <dd>
                  Up to {data.outlet.maxPartySize} guests (larger groups via
                  enquiry)
                </dd>
              </div>
            </dl>
          </section>

          <ReviewsSection
            ratingSummary={data.ratingSummary}
            reviews={data.reviews}
          />
        </div>

        <div className="res-sidebar">
          <BookingWidget
            outletId={data.outlet.id}
            citySlug={data.outlet.citySlug}
            outletSlug={data.outlet.slug}
            restaurantName={data.outlet.name}
            maxPartySize={data.outlet.maxPartySize}
            initialDate={data.selectedDate}
            initialPartySize={data.selectedPartySize}
            initialAvailability={data.availability}
            offers={data.offers.map((offer) => ({
              id: offer.id,
              title: offer.title,
            }))}
            preferredSlotIso={preferredSlot}
          />
        </div>
      </div>
    </main>
  );
}
