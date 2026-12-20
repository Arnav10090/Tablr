import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter } from "k6/metrics";

// Run modes:
//   realistic (1-3s think time per VU, ~0.5 req/s/VU; does NOT generate 2,000 RPS at 200 VUs):
//     k6 run -e BASE_URL=http://localhost:8080 -e MODE=realistic -e VUS=200 -e DURATION=30s perf/discovery.k6.js
//   stress (closed-loop 50ms think time on a small hot query set):
//     k6 run -e BASE_URL=http://localhost:8080 -e MODE=stress -e VUS=200 -e DURATION=30s perf/discovery.k6.js
//   diverse (pool of >= 5,000 distinct normalized queries, skewed popularity):
//     k6 run -e BASE_URL=http://localhost:8080 -e MODE=diverse -e VUS=200 -e DURATION=30s perf/discovery.k6.js
const BASE_URL = __ENV.BASE_URL || "http://localhost:3000";
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || "30s";
const MODE = __ENV.MODE || "stress";
const THINK_MS = __ENV.THINK_MS ? Number(__ENV.THINK_MS) : null;
const SKEW_POWER = Number(__ENV.SKEW_POWER || 4.0);
const DIVERSE_POOL_SIZE = Math.max(5000, Number(__ENV.POOL_SIZE || 5500));

const CITIES = [
  "nagpur",
  "pune",
  "mumbai",
  "bengaluru",
  "delhi-ncr",
  "hyderabad",
  "chennai",
  "kolkata",
];
const LOCALITIES = {
  nagpur: "Dharampeth",
  pune: "Koregaon Park",
  mumbai: "Bandra",
  bengaluru: "Indiranagar",
  "delhi-ncr": "Connaught Place",
  hyderabad: "Jubilee Hills",
  chennai: "T. Nagar",
  kolkata: "Park Street",
};
const QUERIES = [
  "biryani",
  "dosa",
  "paneer",
  "misal",
  "pizza",
  "coffee",
  "amber",
  "saffron",
  "copper",
  "terrace",
  "garden",
  "bistro",
  "pasta",
  "noodles",
  "idli",
  "poha",
  "hummus",
  "courtyard",
  "kitchen",
  "table",
];
const TIME_BUCKETS = [
  "12:00",
  "12:15",
  "12:30",
  "12:45",
  "13:00",
  "13:30",
  "14:00",
  "18:30",
  "19:00",
  "19:15",
  "19:30",
  "19:45",
  "20:00",
  "20:30",
  "21:00",
  "21:30",
];
const PARTY_SIZES = [1, 2, 3, 4, 5, 6, 7, 8];
const FILTERS = [
  "",
  "&cuisine=Indian",
  "&price=mid",
  "&rating=4",
  "&hasOffers=true",
  "&amenity=Outdoor+seating",
];
const SORTS = [
  "relevance",
  "rating",
  "price",
  "popularity",
  "offer",
  "distance",
];
const PAGES = [1, 2, 3];

function istDate(daysAhead = 3) {
  const date = new Date(Date.now() + (daysAhead * 86400 + 330 * 60) * 1000);
  return date.toISOString().slice(0, 10);
}

const TARGET_DATE = __ENV.SEARCH_DATE || istDate(3);
const NEXT_30_DATES = Array.from({ length: 30 }, (_, i) => istDate(i));

// Build a deterministic pool of >= 5,000 distinct normalized search URLs
// using a coprime stride over the full mixed-radix Cartesian product.
function buildDiverseSearchPool(targetSize) {
  const totalSpace =
    CITIES.length *
    NEXT_30_DATES.length *
    TIME_BUCKETS.length *
    PARTY_SIZES.length *
    FILTERS.length *
    SORTS.length *
    PAGES.length; // 3,317,760
  // 600,011 is prime and coprime to totalSpace (2^13 * 3^4 * 5^2).
  const stride = 600011;
  const seen = new Set();
  const pool = [];
  const cap = Math.min(targetSize, totalSpace);
  for (let i = 0; i < totalSpace && pool.length < cap; i += 1) {
    let n = (i * stride) % totalSpace;
    const city = CITIES[n % CITIES.length];
    n = Math.floor(n / CITIES.length);
    const date = NEXT_30_DATES[n % NEXT_30_DATES.length];
    n = Math.floor(n / NEXT_30_DATES.length);
    const time = TIME_BUCKETS[n % TIME_BUCKETS.length];
    n = Math.floor(n / TIME_BUCKETS.length);
    const partySize = PARTY_SIZES[n % PARTY_SIZES.length];
    n = Math.floor(n / PARTY_SIZES.length);
    const filter = FILTERS[n % FILTERS.length];
    n = Math.floor(n / FILTERS.length);
    const sort = SORTS[n % SORTS.length];
    n = Math.floor(n / SORTS.length);
    const page = PAGES[n % PAGES.length];
    const extraLoc =
      sort === "distance"
        ? `&locality=${encodeURIComponent(LOCALITIES[city])}`
        : "";
    const qs = `city=${city}&date=${date}&time=${encodeURIComponent(time)}&partySize=${partySize}${filter}&sort=${sort}${extraLoc}&page=${page}`;
    if (!seen.has(qs)) {
      seen.add(qs);
      pool.push(qs);
    }
  }
  return pool;
}

function buildDiverseAutocompletePool() {
  const seen = new Set();
  const pool = [];
  for (const city of CITIES) {
    for (const q of QUERIES) {
      for (const len of [2, 3, 4, q.length]) {
        const prefix = q.slice(0, Math.min(len, q.length));
        const qs = `city=${city}&q=${encodeURIComponent(prefix)}`;
        if (!seen.has(qs)) {
          seen.add(qs);
          pool.push(qs);
        }
      }
    }
  }
  return pool;
}

const DIVERSE_SEARCH_POOL = new SharedArray("diverse_search_pool", () =>
  MODE === "diverse" ? buildDiverseSearchPool(DIVERSE_POOL_SIZE) : [],
);
const DIVERSE_AC_POOL = new SharedArray("diverse_ac_pool", () =>
  MODE === "diverse" ? buildDiverseAutocompletePool() : [],
);

const searchHit = new Counter("search_cache_hit");
const searchCoalesced = new Counter("search_cache_coalesced");
const searchMiss = new Counter("search_cache_miss");
const searchBypass = new Counter("search_cache_bypass");
const searchOther = new Counter("search_cache_other");

const acHit = new Counter("ac_cache_hit");
const acCoalesced = new Counter("ac_cache_coalesced");
const acMiss = new Counter("ac_cache_miss");
const acBypass = new Counter("ac_cache_bypass");
const acOther = new Counter("ac_cache_other");

function recordCacheHeader(res, endpoint) {
  const raw = String(
    res.headers["X-Cache"] || res.headers["x-cache"] || "",
  ).toUpperCase();
  if (endpoint === "search") {
    if (raw === "HIT") searchHit.add(1);
    else if (raw === "COALESCED") searchCoalesced.add(1);
    else if (raw === "MISS") searchMiss.add(1);
    else if (raw === "BYPASS") searchBypass.add(1);
    else searchOther.add(1);
  } else {
    if (raw === "HIT") acHit.add(1);
    else if (raw === "COALESCED") acCoalesced.add(1);
    else if (raw === "MISS") acMiss.add(1);
    else if (raw === "BYPASS") acBypass.add(1);
    else acOther.add(1);
  }
}

function pickSkewed(pool) {
  const idx = Math.floor(Math.pow(Math.random(), SKEW_POWER) * pool.length);
  return pool[Math.min(pool.length - 1, idx)];
}

function thinkTime() {
  if (THINK_MS !== null) {
    sleep(THINK_MS / 1000);
    return;
  }
  if (MODE === "realistic") {
    // 1 to 3 seconds of realistic user think time between requests.
    sleep(1 + Math.random() * 2);
  } else {
    // Closed-loop pause (50 ms) for stress and diverse saturation tests.
    sleep(0.05);
  }
}

export const options = {
  summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"],
  scenarios: {
    search: {
      executor: "constant-vus",
      exec: "runSearch",
      vus: Math.max(1, Math.floor(VUS * 0.6)),
      duration: DURATION,
    },
    autocomplete: {
      executor: "constant-vus",
      exec: "runAutocomplete",
      vus: Math.max(1, Math.ceil(VUS * 0.4)),
      duration: DURATION,
    },
  },
  thresholds: {
    "http_req_duration{endpoint:search}": ["p(95)<300"],
    "http_req_duration{endpoint:autocomplete}": ["p(95)<200"],
    "http_req_failed{endpoint:search}": ["rate<0.01"],
    "http_req_failed{endpoint:autocomplete}": ["rate<0.01"],
  },
};

export function runSearch() {
  let qs;
  if (MODE === "diverse") {
    qs = pickSkewed(DIVERSE_SEARCH_POOL);
  } else {
    const city = CITIES[(__VU + __ITER) % CITIES.length];
    const partySize =
      PARTY_SIZES[__ITER % 3 === 0 ? 1 : __ITER % 3 === 1 ? 3 : 5];
    qs = `city=${city}&date=${TARGET_DATE}&time=19%3A00&partySize=${partySize}`;
  }
  const res = http.get(`${BASE_URL}/api/v1/restaurants/search?${qs}`, {
    tags: { endpoint: "search" },
  });
  recordCacheHeader(res, "search");
  check(res, {
    "search status 200": (r) => r.status === 200,
  });
  thinkTime();
}

export function runAutocomplete() {
  let qs;
  if (MODE === "diverse") {
    qs = pickSkewed(DIVERSE_AC_POOL);
  } else {
    const city = CITIES[(__VU + __ITER) % CITIES.length];
    const q = QUERIES[(__VU + __ITER) % 7];
    qs = `city=${city}&q=${encodeURIComponent(q)}`;
  }
  const res = http.get(`${BASE_URL}/api/v1/restaurants/autocomplete?${qs}`, {
    tags: { endpoint: "autocomplete" },
  });
  recordCacheHeader(res, "autocomplete");
  check(res, {
    "autocomplete status 200": (r) => r.status === 200,
  });
  thinkTime();
}

function metricCount(data, name) {
  return data.metrics[name] ? data.metrics[name].values.count : 0;
}

function formatRatio(label, counts) {
  const total =
    counts.hit + counts.coalesced + counts.miss + counts.bypass + counts.other;
  const pct = (n) =>
    total === 0 ? "0.0%" : `${((n / total) * 100).toFixed(1)}%`;
  return `${label}: total=${total} HIT=${counts.hit} (${pct(counts.hit)}) COALESCED=${counts.coalesced} (${pct(counts.coalesced)}) MISS=${counts.miss} (${pct(counts.miss)}) BYPASS=${counts.bypass} (${pct(counts.bypass)}) OTHER=${counts.other} (${pct(counts.other)})`;
}

function formatDuration(data, metricName) {
  const m = data.metrics[metricName];
  if (!m) return "n/a";
  const v = m.values;
  return `p50=${v.med.toFixed(2)}ms p95=${v["p(95)"].toFixed(2)}ms p99=${(v["p(99)"] ?? 0).toFixed(2)}ms avg=${v.avg.toFixed(2)}ms`;
}

export function handleSummary(data) {
  const reqs = data.metrics.http_reqs?.values;
  const searchDur = formatDuration(data, "http_req_duration{endpoint:search}");
  const acDur = formatDuration(
    data,
    "http_req_duration{endpoint:autocomplete}",
  );
  const searchFailed =
    (data.metrics["http_req_failed{endpoint:search}"]?.values.rate ?? 0) * 100;
  const acFailed =
    (data.metrics["http_req_failed{endpoint:autocomplete}"]?.values.rate ?? 0) *
    100;

  const lines = [
    `\n=== Tablr k6 Summary (MODE=${MODE}, VUS=${VUS}, DURATION=${DURATION}) ===`,
    MODE === "diverse"
      ? `Pools: search=${DIVERSE_SEARCH_POOL.length} distinct queries, autocomplete=${DIVERSE_AC_POOL.length} distinct queries (skewPower=${SKEW_POWER})`
      : `Pools: small hot query set`,
    `Throughput: ${reqs ? reqs.rate.toFixed(1) : "0"} req/s (${reqs ? reqs.count : 0} total)`,
    `Search:       ${searchDur} errors=${searchFailed.toFixed(2)}%`,
    `Autocomplete: ${acDur} errors=${acFailed.toFixed(2)}%`,
    formatRatio("X-Cache (search)", {
      hit: metricCount(data, "search_cache_hit"),
      coalesced: metricCount(data, "search_cache_coalesced"),
      miss: metricCount(data, "search_cache_miss"),
      bypass: metricCount(data, "search_cache_bypass"),
      other: metricCount(data, "search_cache_other"),
    }),
    formatRatio("X-Cache (autocomplete)", {
      hit: metricCount(data, "ac_cache_hit"),
      coalesced: metricCount(data, "ac_cache_coalesced"),
      miss: metricCount(data, "ac_cache_miss"),
      bypass: metricCount(data, "ac_cache_bypass"),
      other: metricCount(data, "ac_cache_other"),
    }),
    "",
  ];
  return {
    stdout: lines.join("\n"),
  };
}
