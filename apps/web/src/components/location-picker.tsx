"use client";

import { useState } from "react";
import { listLocalitiesForCity } from "@/lib/discovery/geo";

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
  const [lat, setLat] = useState(initialLat);
  const [lon, setLon] = useState(initialLon);
  const [status, setStatus] = useState<string>("");
  const localities = listLocalitiesForCity(city);

  function handleLocalityChange(value: string) {
    setLocality(value);
    if (value) {
      setLat("");
      setLon("");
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
        setLat(position.coords.latitude.toFixed(6));
        setLon(position.coords.longitude.toFixed(6));
        setLocality("");
        setStatus("Using your current location");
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
