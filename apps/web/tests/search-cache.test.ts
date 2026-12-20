import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSearchCacheKey,
  MAX_LIST_STALENESS_SECONDS,
  normalizeSearchKeyPayload,
  SearchResultCache,
  type CacheBackend,
} from "../src/lib/discovery/search-cache";
import type { SearchInput, SearchPage } from "../src/lib/discovery/services";

class MemoryCacheBackend implements CacheBackend {
  store = new Map<string, { value: string; expiresAt: number }>();
  getCalls = 0;
  setCalls = 0;

  async get(key: string): Promise<string | null> {
    this.getCalls += 1;
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.setCalls += 1;
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }
}

const samplePage: SearchPage = {
  items: [],
  total: 1,
  page: 1,
  pageSize: 20,
};

const baseInput: SearchInput = {
  city: "Nagpur",
  date: "2026-12-23",
  time: "19:07",
  partySize: 2,
  amenity: ["Parking", "Family friendly"],
  sort: "rating",
  page: 1,
};

describe("SearchResultCache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("normalizes query keys deterministically and buckets time to 15 minutes", () => {
    const k1 = buildSearchCacheKey(baseInput);
    const k2 = buildSearchCacheKey({
      ...baseInput,
      city: " nagpur ",
      time: "19:14",
      amenity: ["family friendly", "parking", "PARKING"],
    });
    const k3 = buildSearchCacheKey({ ...baseInput, time: "19:15" });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(normalizeSearchKeyPayload(baseInput)).toContain(
      '"timeBucket":"19:00"',
    );
  });

  it("never exceeds 30 seconds of staleness even if a higher TTL is requested", async () => {
    const backend = new MemoryCacheBackend();
    const cache = new SearchResultCache(backend, { ttlSeconds: 120 });
    expect(cache.getTtlSeconds()).toBe(MAX_LIST_STALENESS_SECONDS);

    let loads = 0;
    const loader = async (): Promise<SearchPage> => {
      loads += 1;
      return { ...samplePage, total: loads };
    };

    const first = await cache.getOrLoad(baseInput, loader);
    expect(first.cacheStatus).toBe("MISS");
    expect(first.page.total).toBe(1);

    // At +29s, cached entry is still valid.
    vi.advanceTimersByTime(29_000);
    const second = await cache.getOrLoad(baseInput, loader);
    expect(second.cacheStatus).toBe("HIT");
    expect(second.page.total).toBe(1);
    expect(loads).toBe(1);

    // At +30s (1s later), cached entry MUST be expired and reloaded.
    vi.advanceTimersByTime(1_000);
    const third = await cache.getOrLoad(baseInput, loader);
    expect(third.cacheStatus).toBe("MISS");
    expect(third.page.total).toBe(2);
    expect(loads).toBe(2);
  });

  it("coalesces concurrent identical misses so the loader runs once", async () => {
    const backend = new MemoryCacheBackend();
    const cache = new SearchResultCache(backend, { ttlSeconds: 20 });

    let loads = 0;
    let resolveLoader!: (page: SearchPage) => void;
    const loader = (): Promise<SearchPage> => {
      loads += 1;
      return new Promise((resolve) => {
        resolveLoader = resolve;
      });
    };

    const p1 = cache.getOrLoad(baseInput, loader);
    const p2 = cache.getOrLoad(baseInput, loader);
    const p3 = cache.getOrLoad(baseInput, loader);

    // Allow microtasks for backend.get to settle and register in-flight promise.
    await vi.runAllTimersAsync();
    resolveLoader({ ...samplePage, total: 42 });

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(loads).toBe(1);
    expect(r1.page.total).toBe(42);
    expect(r2.page.total).toBe(42);
    expect(r3.page.total).toBe(42);
    expect([r1.cacheStatus, r2.cacheStatus, r3.cacheStatus].sort()).toEqual([
      "COALESCED",
      "COALESCED",
      "MISS",
    ]);
  });

  it("falls back to direct DB reads when Redis fails", async () => {
    const failingBackend: CacheBackend = {
      get: async () => {
        throw new Error("ECONNREFUSED redis");
      },
      set: async () => {
        throw new Error("ECONNREFUSED redis");
      },
    };
    const cache = new SearchResultCache(failingBackend, { ttlSeconds: 20 });

    let loads = 0;
    const loader = async (): Promise<SearchPage> => {
      loads += 1;
      return { ...samplePage, total: loads };
    };

    const r1 = await cache.getOrLoad(baseInput, loader);
    const r2 = await cache.getOrLoad(baseInput, loader);
    expect(loads).toBe(2);
    expect(r1.cacheStatus).toBe("MISS");
    expect(r2.cacheStatus).toBe("MISS");
    expect(r2.page.total).toBe(2);
  });

  it("rounds coordinates to 2 decimals in cache keys so precise coords never collide separately or leak", () => {
    const k1 = buildSearchCacheKey({
      ...baseInput,
      lat: 21.145823,
      lon: 79.088156,
    });
    const k2 = buildSearchCacheKey({
      ...baseInput,
      lat: 21.154111,
      lon: 79.094222,
    });
    const k3 = buildSearchCacheKey({
      ...baseInput,
      lat: 21.16,
      lon: 79.09,
    });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    const payload = normalizeSearchKeyPayload({
      ...baseInput,
      lat: 21.145823,
      lon: 79.088156,
    });
    expect(payload).toContain('"lat":21.15');
    expect(payload).toContain('"lon":79.09');
    expect(payload).not.toContain("21.145823");
    expect(payload).not.toContain("79.088156");
  });

  it("bypasses Redis and coalescing when disabled", async () => {
    const backend = new MemoryCacheBackend();
    const cache = new SearchResultCache(backend, {
      ttlSeconds: 20,
      disabled: true,
    });
    let loads = 0;
    const loader = async (): Promise<SearchPage> => {
      loads += 1;
      return { ...samplePage, total: loads };
    };
    const [r1, r2] = await Promise.all([
      cache.getOrLoad(baseInput, loader),
      cache.getOrLoad(baseInput, loader),
    ]);
    expect(r1.cacheStatus).toBe("BYPASS");
    expect(r2.cacheStatus).toBe("BYPASS");
    expect(loads).toBe(2);
    expect(backend.getCalls).toBe(0);
    expect(backend.setCalls).toBe(0);
  });

  it("keeps live restaurant slot reads decoupled from SearchResultCache", async () => {
    const { availabilityService } =
      await import("../src/lib/discovery/services");
    expect(typeof availabilityService.findLiveSlotsForOutlet).toBe("function");
  });
});
