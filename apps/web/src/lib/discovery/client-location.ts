"use client";

import { useSyncExternalStore } from "react";
import type { Coordinates } from "./geo";

/**
 * Holds the diner's precise geolocation strictly in browser memory.
 * Never persisted to storage, cookies, URLs, logs, or analytics.
 */
let preciseUserPoint: Coordinates | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function setInMemoryUserLocation(point: Coordinates | null): void {
  preciseUserPoint = point;
  notify();
}

export function getInMemoryUserLocation(): Coordinates | null {
  return preciseUserPoint;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInMemoryUserLocation(): Coordinates | null {
  return useSyncExternalStore(subscribe, getInMemoryUserLocation, () => null);
}
