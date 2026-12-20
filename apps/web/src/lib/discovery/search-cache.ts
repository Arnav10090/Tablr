import Redis from "ioredis";
import { createHash } from "node:crypto";
import { env } from "@tablr/config";
import { roundCoordForSharing } from "./geo";
import type { SearchInput, SearchPage } from "./services";

export type CacheStatus = "HIT" | "COALESCED" | "MISS" | "BYPASS";

export const MAX_LIST_STALENESS_SECONDS = 30;
export const DEFAULT_SEARCH_CACHE_TTL_SECONDS = 20;
export const SEARCH_CACHE_CONTROL =
  "public, s-maxage=15, stale-while-revalidate=15";
export const LIVE_INVENTORY_CACHE_CONTROL = "no-store, max-age=0";

export interface CacheBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

type CachedEnvelope = {
  expiresAt: number;
  data: SearchPage;
};

/**
 * Bucket HH:MM clock time into 15-minute intervals so nearby searches share
 * cache entries while matching slot cadence.
 */
function bucketTime(time: string | undefined): string {
  if (!time) return "";
  const [hourStr, minuteStr] = time.split(":");
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return "";
  const bucketedMinute = Math.floor(minute / 15) * 15;
  return `${String(hour).padStart(2, "0")}:${String(bucketedMinute).padStart(2, "0")}`;
}

export function normalizeSearchKeyPayload(input: SearchInput): string {
  const amenities = [
    ...new Set((input.amenity ?? []).map((a) => a.trim().toLowerCase())),
  ].sort();
  const normalized = {
    city: input.city.trim().toLowerCase(),
    q: (input.q ?? "").trim().toLowerCase(),
    cuisine: (input.cuisine ?? "").trim().toLowerCase(),
    price: input.price ?? "",
    rating: input.rating ?? "",
    distanceKm: input.distanceKm ?? "",
    lat: typeof input.lat === "number" ? roundCoordForSharing(input.lat) : "",
    lon: typeof input.lon === "number" ? roundCoordForSharing(input.lon) : "",
    locality: (input.locality ?? "").trim().toLowerCase(),
    hasOffers: Boolean(input.hasOffers),
    amenity: amenities,
    sort: input.sort ?? "relevance",
    date: input.date ?? "",
    timeBucket: bucketTime(input.time),
    partySize: input.partySize ?? "",
    page: Math.max(1, input.page ?? 1),
  };
  return JSON.stringify(normalized);
}

export function buildSearchCacheKey(input: SearchInput): string {
  const hash = createHash("sha256")
    .update(normalizeSearchKeyPayload(input))
    .digest("hex")
    .slice(0, 24);
  return `tablr:search:v1:${input.city.trim().toLowerCase()}:${hash}`;
}

export class RedisCacheBackend implements CacheBackend {
  private client: Redis | null = null;
  private circuitOpenUntil = 0;
  private readonly cooldownMs: number;

  constructor(
    private readonly redisUrl: string,
    options?: { cooldownMs?: number },
  ) {
    this.cooldownMs = options?.cooldownMs ?? 5_000;
  }

  private getClient(): Redis | null {
    if (!this.redisUrl || Date.now() < this.circuitOpenUntil) {
      return null;
    }
    if (!this.client) {
      this.client = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 500,
        commandTimeout: 250,
        retryStrategy: () => null,
      });
      this.client.on("error", () => {
        this.tripCircuit();
      });
    }
    return this.client;
  }

  private tripCircuit(): void {
    this.circuitOpenUntil = Date.now() + this.cooldownMs;
  }

  async get(key: string): Promise<string | null> {
    const client = this.getClient();
    if (!client) return null;
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      return await client.get(key);
    } catch {
      this.tripCircuit();
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const client = this.getClient();
    if (!client) return;
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      await client.set(key, value, "EX", ttlSeconds);
    } catch {
      this.tripCircuit();
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      this.client.disconnect();
      this.client = null;
    }
  }
}

export class SearchResultCache {
  private readonly ttlSeconds: number;
  private readonly disabled: boolean;
  private readonly inFlight = new Map<string, Promise<SearchPage>>();
  private readonly now: () => number;

  constructor(
    private readonly backend: CacheBackend | null,
    options?: { ttlSeconds?: number; now?: () => number; disabled?: boolean },
  ) {
    const requested = options?.ttlSeconds ?? DEFAULT_SEARCH_CACHE_TTL_SECONDS;
    // Enforce PRD BK-11: list-page availability may never be cached > 30s.
    this.ttlSeconds = Math.min(
      MAX_LIST_STALENESS_SECONDS,
      Math.max(1, Math.floor(requested)),
    );
    this.disabled = options?.disabled ?? false;
    this.now = options?.now ?? (() => Date.now());
  }

  getTtlSeconds(): number {
    return this.ttlSeconds;
  }

  isDisabled(): boolean {
    return this.disabled;
  }

  async getOrLoad(
    input: SearchInput,
    loader: () => Promise<SearchPage>,
  ): Promise<{ page: SearchPage; cacheStatus: CacheStatus }> {
    if (this.disabled) {
      return { page: await loader(), cacheStatus: "BYPASS" };
    }
    const key = buildSearchCacheKey(input);

    if (this.backend) {
      try {
        const raw = await this.backend.get(key);
        if (raw) {
          const parsed = JSON.parse(raw) as CachedEnvelope;
          if (
            typeof parsed?.expiresAt === "number" &&
            parsed.expiresAt > this.now() &&
            parsed.data
          ) {
            return { page: parsed.data, cacheStatus: "HIT" };
          }
        }
      } catch {
        // Fall through to DB loader when cache read fails or payload is malformed.
      }
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return { page: await pending, cacheStatus: "COALESCED" };
    }

    const promise = (async () => {
      const data = await loader();
      if (this.backend) {
        const envelope: CachedEnvelope = {
          expiresAt: this.now() + this.ttlSeconds * 1000,
          data,
        };
        try {
          await this.backend.set(
            key,
            JSON.stringify(envelope),
            this.ttlSeconds,
          );
        } catch {
          // Best-effort cache write; never fail the request on Redis errors.
        }
      }
      return data;
    })();

    this.inFlight.set(key, promise);
    try {
      return { page: await promise, cacheStatus: "MISS" };
    } finally {
      this.inFlight.delete(key);
    }
  }
}

export function createDefaultSearchCache(): SearchResultCache {
  const disabled = env.DISABLE_SEARCH_CACHE;
  const redisUrl = disabled ? "" : env.REDIS_URL?.trim();
  const backend = redisUrl ? new RedisCacheBackend(redisUrl) : null;
  return new SearchResultCache(backend, {
    ttlSeconds: DEFAULT_SEARCH_CACHE_TTL_SECONDS,
    disabled,
  });
}
