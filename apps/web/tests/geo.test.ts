import { describe, expect, it } from "vitest";
import {
  haversineKm,
  listLocalitiesForCity,
  resolveSelectedPoint,
} from "../src/lib/discovery/geo";

describe("geo distance utilities", () => {
  it("returns 0 km for identical coordinates", () => {
    const point = { lat: 21.1458, lon: 79.0882 };
    expect(haversineKm(point, point)).toBeCloseTo(0, 6);
  });

  it("computes accurate great-circle distance between Nagpur and Pune", () => {
    const nagpur = { lat: 21.1458, lon: 79.0882 };
    const pune = { lat: 18.5204, lon: 73.8567 };
    const distance = haversineKm(nagpur, pune);
    expect(distance).toBeGreaterThan(615);
    expect(distance).toBeLessThan(630);
  });

  it("resolves explicit geolocation coordinates ahead of locality", () => {
    const point = resolveSelectedPoint({
      city: "nagpur",
      lat: 21.15,
      lon: 79.09,
      locality: "Civil Lines",
    });
    expect(point).toEqual({
      lat: 21.15,
      lon: 79.09,
      label: "your location",
      source: "geolocation",
    });
  });

  it("resolves a known locality centroid case-insensitively", () => {
    const point = resolveSelectedPoint({
      city: "pune",
      locality: "koregaon park",
    });
    expect(point).toMatchObject({
      label: "Koregaon Park",
      source: "locality",
    });
  });

  it("returns null when no coordinates or known locality are selected", () => {
    expect(resolveSelectedPoint({ city: "nagpur" })).toBeNull();
    expect(
      resolveSelectedPoint({ city: "nagpur", locality: "Unknown Area" }),
    ).toBeNull();
    expect(
      resolveSelectedPoint({ city: "nagpur", lat: 999, lon: 79.0882 }),
    ).toBeNull();
  });

  it("lists localities for configured cities", () => {
    expect(listLocalitiesForCity("nagpur")).toContain("Civil Lines");
    expect(listLocalitiesForCity("mumbai")).toContain("Bandra");
    expect(listLocalitiesForCity("unknown-city")).toEqual([]);
  });
});
