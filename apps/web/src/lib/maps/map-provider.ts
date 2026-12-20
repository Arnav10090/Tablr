export type MapLocation = {
  name: string;
  address: string;
  locality: string;
  cityName: string;
  latitude: number;
  longitude: number;
};

export type MapRenderModel = {
  provider: string;
  title: string;
  subtitle: string;
  coordinatesLabel: string;
  directionsUrl: string;
  isPlaceholder: boolean;
};

/**
 * Abstraction for map rendering and directions links (PRD §14.5).
 * Production deployments can swap in Google Maps, Mapbox, or MapmyIndia.
 */
export interface MapProvider {
  readonly id: string;
  buildViewModel(location: MapLocation): MapRenderModel;
  getDirectionsUrl(location: MapLocation): string;
}

export class StaticDevMapProvider implements MapProvider {
  readonly id = "static-dev";

  getDirectionsUrl(location: MapLocation): string {
    const dest = `${location.latitude.toFixed(6)},${location.longitude.toFixed(6)}`;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  }

  buildViewModel(location: MapLocation): MapRenderModel {
    return {
      provider: this.id,
      title: location.locality,
      subtitle: `${location.address}, ${location.cityName}`,
      coordinatesLabel: `${location.latitude.toFixed(4)}° N, ${location.longitude.toFixed(4)}° E`,
      directionsUrl: this.getDirectionsUrl(location),
      isPlaceholder: true,
    };
  }
}

export const mapProvider: MapProvider = new StaticDevMapProvider();
