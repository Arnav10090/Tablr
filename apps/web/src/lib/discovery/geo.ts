export type Coordinates = {
  lat: number;
  lon: number;
};

export type SelectedPoint = Coordinates & {
  label: string;
  source: "geolocation" | "locality";
};

const EARTH_RADIUS_KM = 6371;
export const SHARED_COORD_DECIMALS = 2;

/**
 * Round a latitude or longitude to 2 decimal places (~1 km resolution) so
 * shareable URLs and cache keys never retain precise user coordinates.
 */
export function roundCoordForSharing(value: number): number {
  const factor = 10 ** SHARED_COORD_DECIMALS;
  const rounded = Math.round(value * factor) / factor;
  // Avoid -0 in serialized JSON or query strings.
  return rounded === 0 ? 0 : rounded;
}

export function formatCoordForUrl(value: number): string {
  return roundCoordForSharing(value).toFixed(SHARED_COORD_DECIMALS);
}

export function sanitizeCoordinatesForUrl(
  lat?: number,
  lon?: number,
): Coordinates | null {
  if (
    typeof lat !== "number" ||
    typeof lon !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }
  return {
    lat: roundCoordForSharing(lat),
    lon: roundCoordForSharing(lon),
  };
}

export function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two WGS-84 coordinates in kilometres.
 * Matches the SQL Haversine expression used in PostgresSearchService.
 */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * sinLon * sinLon;
  return EARTH_RADIUS_KM * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const LOCALITY_CENTROIDS: Record<string, Record<string, Coordinates>> = {
  nagpur: {
    "Civil Lines": { lat: 21.1539, lon: 79.0672 },
    Dharampeth: { lat: 21.1419, lon: 79.0628 },
    Ramdaspeth: { lat: 21.1363, lon: 79.0764 },
    Sadar: { lat: 21.1636, lon: 79.0802 },
    Sitabuldi: { lat: 21.1458, lon: 79.0882 },
    "Manish Nagar": { lat: 21.0928, lon: 79.0666 },
  },
  pune: {
    "Koregaon Park": { lat: 18.5362, lon: 73.8939 },
    Kothrud: { lat: 18.5074, lon: 73.8077 },
    Baner: { lat: 18.559, lon: 73.7868 },
    "Viman Nagar": { lat: 18.5679, lon: 73.9143 },
    Shivajinagar: { lat: 18.5308, lon: 73.8475 },
    Aundh: { lat: 18.558, lon: 73.8075 },
  },
  mumbai: {
    Bandra: { lat: 19.0596, lon: 72.8295 },
    Fort: { lat: 18.9322, lon: 72.8347 },
    "Andheri West": { lat: 19.1364, lon: 72.8296 },
    "Lower Parel": { lat: 18.9977, lon: 72.8376 },
    Juhu: { lat: 19.1075, lon: 72.8263 },
    Colaba: { lat: 18.9067, lon: 72.8147 },
  },
  bengaluru: {
    Indiranagar: { lat: 12.9784, lon: 77.6408 },
    Koramangala: { lat: 12.9352, lon: 77.6245 },
    Whitefield: { lat: 12.9698, lon: 77.7499 },
    Jayanagar: { lat: 12.9308, lon: 77.5838 },
    "MG Road": { lat: 12.9756, lon: 77.6066 },
    "HSR Layout": { lat: 12.9121, lon: 77.6446 },
  },
  "delhi-ncr": {
    "Connaught Place": { lat: 28.6315, lon: 77.2167 },
    "Hauz Khas": { lat: 28.5494, lon: 77.2001 },
    "Cyber Hub": { lat: 28.495, lon: 77.0895 },
    "Khan Market": { lat: 28.6001, lon: 77.227 },
    Saket: { lat: 28.5244, lon: 77.2066 },
    "Sector 18 Noida": { lat: 28.5708, lon: 77.3261 },
  },
  hyderabad: {
    "Jubilee Hills": { lat: 17.4319, lon: 78.4073 },
    "Banjara Hills": { lat: 17.4156, lon: 78.4347 },
    Gachibowli: { lat: 17.4401, lon: 78.3489 },
    Madhapur: { lat: 17.4483, lon: 78.3915 },
    Begumpet: { lat: 17.4447, lon: 78.4664 },
    "Hitech City": { lat: 17.4435, lon: 78.3772 },
  },
  chennai: {
    "T. Nagar": { lat: 13.0418, lon: 80.2341 },
    Adyar: { lat: 13.0012, lon: 80.2565 },
    "Anna Nagar": { lat: 13.085, lon: 80.2101 },
    Velachery: { lat: 12.9815, lon: 80.218 },
    Nungambakkam: { lat: 13.0569, lon: 80.2425 },
    "Besant Nagar": { lat: 13.0003, lon: 80.2667 },
  },
  kolkata: {
    "Park Street": { lat: 22.5535, lon: 88.3526 },
    "Salt Lake": { lat: 22.5867, lon: 88.4178 },
    Ballygunge: { lat: 22.528, lon: 88.3659 },
    "New Town": { lat: 22.5804, lon: 88.4748 },
    Gariahat: { lat: 22.5177, lon: 88.3658 },
    Alipore: { lat: 22.5313, lon: 88.3324 },
  },
};

export function listLocalitiesForCity(city: string): string[] {
  return Object.keys(LOCALITY_CENTROIDS[city.toLowerCase()] ?? {});
}

export function resolveSelectedPoint(input: {
  city: string;
  lat?: number;
  lon?: number;
  locality?: string;
}): SelectedPoint | null {
  if (
    typeof input.lat === "number" &&
    typeof input.lon === "number" &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lon) &&
    input.lat >= -90 &&
    input.lat <= 90 &&
    input.lon >= -180 &&
    input.lon <= 180
  ) {
    return {
      lat: input.lat,
      lon: input.lon,
      label: "your location",
      source: "geolocation",
    };
  }

  if (input.locality) {
    const cityMap = LOCALITY_CENTROIDS[input.city.toLowerCase()];
    if (cityMap) {
      const target = input.locality.trim().toLowerCase();
      for (const [name, coords] of Object.entries(cityMap)) {
        if (name.toLowerCase() === target) {
          return {
            lat: coords.lat,
            lon: coords.lon,
            label: name,
            source: "locality",
          };
        }
      }
    }
  }

  return null;
}
