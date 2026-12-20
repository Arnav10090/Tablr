"use client";

import { useState } from "react";
import { setInMemoryUserLocation } from "@/lib/discovery/client-location";
import {
  formatCoordForUrl,
  listLocalitiesForCity,
  sanitizeCoordinatesForUrl,
} from "@/lib/discovery/geo";

function initialRoundedCoord(raw: string): string {
  if (!raw) return "";
  const num = Number(raw);
  if (!Number.isFinite(num)) return "";
  return formatCoordForUrl(num);
}

export function LocationPicker({
  city,
  initialLocality,
  initialLat,
  initialLon,
}: {
  city: string;
  initialLocality: string;
  initialLat: string;
  initialLon: string;
}) {
  const [locality, setLocality] = useState(initialLocality);
  const [lat, setLat] = useState(() => initialRoundedCoord(initialLat));
  const [lon, setLon] = useState(() => initialRoundedCoord(initialLon));
  const [status, setStatus] = useState<string>("");
  const localities = listLocalitiesForCity(city);

  function handleLocalityChange(value: string) {
    setLocality(value);
    if (value) {
      setLat("");
      setLon("");
      setInMemoryUserLocation(null);
      setStatus("");
    }
  }

  function handleUseMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("Geolocation is unavailable in this browser.");
      return;
    }
    setStatus("Requesting location…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const preciseLat = position.coords.latitude;
        const preciseLon = position.coords.longitude;
        // Keep precise coordinates strictly in client memory for distance display.
        setInMemoryUserLocation({ lat: preciseLat, lon: preciseLon });
        // Submit only 2-decimal rounded coordinates (~1 km) into shareable URLs.
        const coarse = sanitizeCoordinatesForUrl(preciseLat, preciseLon);
        setLat(coarse ? formatCoordForUrl(coarse.lat) : "");
        setLon(coarse ? formatCoordForUrl(coarse.lon) : "");
        setLocality("");
        setStatus("Using your approximate area in URL (~1 km)");
      },
      () => {
        setStatus("Location permission denied. Choose a locality instead.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );
  }

  return (
    <div className="location-picker">
      <label>
        Area
        <select
          name="locality"
          value={locality}
          onChange={(event) => handleLocalityChange(event.target.value)}
        >
          <option value="">Any area</option>
          {localities.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <input type="hidden" name="lat" value={lat} />
      <input type="hidden" name="lon" value={lon} />
      <button
        type="button"
        onClick={handleUseMyLocation}
        className="secondary-button"
      >
        Use my location
      </button>
      {status && <span role="status">{status}</span>}
    </div>
  );
}
