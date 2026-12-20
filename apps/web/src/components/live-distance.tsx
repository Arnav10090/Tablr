"use client";

import { useInMemoryUserLocation } from "@/lib/discovery/client-location";
import { haversineKm } from "@/lib/discovery/geo";

export function LiveDistance({
  outletLat,
  outletLon,
  fallbackDistanceKm,
  fallbackLabel,
}: {
  outletLat?: number;
  outletLon?: number;
  fallbackDistanceKm: number | null;
  fallbackLabel: string | null;
}) {
  const precisePoint = useInMemoryUserLocation();
  if (
    precisePoint &&
    typeof outletLat === "number" &&
    typeof outletLon === "number"
  ) {
    const distance = haversineKm(precisePoint, {
      lat: outletLat,
      lon: outletLon,
    });
    return <p>{distance.toFixed(1)} km from your location</p>;
  }
  if (fallbackDistanceKm === null) return null;
  return (
    <p>
      {fallbackDistanceKm.toFixed(1)} km from{" "}
      {fallbackLabel ?? "selected location"}
    </p>
  );
}
