import { NextResponse, type NextRequest } from "next/server";
import {
  formatCoordForUrl,
  sanitizeCoordinatesForUrl,
} from "@/lib/discovery/geo";

/**
 * Scrub precise user coordinates (>2 decimal places, finer than ~1 km) from
 * shareable /search URLs with a real HTTP redirect before SSR runs.
 */
export function middleware(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname !== "/search") {
    return NextResponse.next();
  }
  const params = request.nextUrl.searchParams;
  if (!params.has("lat") && !params.has("lon")) {
    return NextResponse.next();
  }
  const rawLat = params.get("lat");
  const rawLon = params.get("lon");
  const coarse = sanitizeCoordinatesForUrl(
    rawLat !== null && rawLat !== "" ? Number(rawLat) : undefined,
    rawLon !== null && rawLon !== "" ? Number(rawLon) : undefined,
  );
  const nextUrl = request.nextUrl.clone();
  if (!coarse) {
    nextUrl.searchParams.delete("lat");
    nextUrl.searchParams.delete("lon");
    return NextResponse.redirect(nextUrl, 307);
  }
  const roundedLat = formatCoordForUrl(coarse.lat);
  const roundedLon = formatCoordForUrl(coarse.lon);
  if (rawLat !== roundedLat || rawLon !== roundedLon) {
    nextUrl.searchParams.set("lat", roundedLat);
    nextUrl.searchParams.set("lon", roundedLon);
    return NextResponse.redirect(nextUrl, 307);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/search"],
};
