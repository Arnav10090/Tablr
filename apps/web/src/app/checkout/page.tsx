import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@tablr/db";
import { formatIstTime } from "@/lib/restaurant/hours";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Checkout (Preview) | Tablr",
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function formatIstFullDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

export default async function CheckoutStubPage({ searchParams }: Props) {
  const raw = await searchParams;
  const city = first(raw.city);
  const slug = first(raw.slug);
  const outletId = first(raw.outletId);
  const slot = first(raw.slot);
  const partySize = first(raw.partySize) || "2";
  const mode = first(raw.mode) === "REQUEST" ? "REQUEST" : "INSTANT";
  const offerId = first(raw.offerId);

  const outlet = outletId
    ? await db.outlet.findUnique({
        where: { id: outletId },
        select: {
          name: true,
          locality: true,
          city: { select: { name: true } },
        },
      })
    : null;
  const offer = offerId
    ? await db.offer.findUnique({
        where: { id: offerId },
        select: { title: true, terms: true },
      })
    : null;

  const backHref =
    city && slug ? `/restaurants/${city}/${slug}` : "/search?city=nagpur";

  return (
    <main className="page-shell">
      <p className="eyebrow">TABLR · CHECKOUT PREVIEW</p>
      <h1>Complete your reservation</h1>
      <section className="checkout-stub-card" aria-label="Selected booking">
        <h2>{outlet ? outlet.name : slug || "Selected restaurant"}</h2>
        {outlet && (
          <p className="muted-text">
            {outlet.locality}, {outlet.city.name}
          </p>
        )}
        <dl className="res-policy-grid">
          <div>
            <dt>Date (IST)</dt>
            <dd>{slot ? formatIstFullDate(slot) : "Not selected"}</dd>
          </div>
          <div>
            <dt>Time (IST)</dt>
            <dd>{slot ? `${formatIstTime(slot)} IST` : "Not selected"}</dd>
          </div>
          <div>
            <dt>Party size</dt>
            <dd>
              {partySize} {partySize === "1" ? "guest" : "guests"}
            </dd>
          </div>
          <div>
            <dt>Confirmation mode</dt>
            <dd>
              {mode === "INSTANT"
                ? "Instant confirmation"
                : "Request (partner confirms within 15 min)"}
            </dd>
          </div>
          {offer && (
            <div>
              <dt>Offer selected</dt>
              <dd>
                <strong>{offer.title}</strong> — {offer.terms}
              </dd>
            </div>
          )}
        </dl>
        <p className="muted-text">
          Checkout stub: slot holds (M4), OTP login, deposits, and payment
          confirmation (M5) will wire directly into this URL selection.
        </p>
        <Link href={backHref} className="secondary-button">
          Back to restaurant page
        </Link>
      </section>
    </main>
  );
}
