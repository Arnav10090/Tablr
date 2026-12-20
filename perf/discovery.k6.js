import http from "k6/http";
import { check, sleep } from "k6";

// Run modes:
//   Realistic (1-3s think time per VU, maps to human browsing / PRD 2,000 RPS peak planning):
//     k6 run -e BASE_URL=http://localhost:8080 -e MODE=realistic -e VUS=200 -e DURATION=30s perf/discovery.k6.js
//   Stress (closed-loop 50ms think time, saturates app replicas):
//     k6 run -e BASE_URL=http://localhost:8080 -e MODE=stress -e VUS=200 -e DURATION=30s perf/discovery.k6.js
const BASE_URL = __ENV.BASE_URL || "http://localhost:3000";
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || "30s";
const MODE = __ENV.MODE || "stress";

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
const QUERIES = [
  "biryani",
  "dosa",
  "paneer",
  "misal",
  "pizza",
  "coffee",
  "amber",
];
const PARTY_SIZES = [2, 4, 6];

function istDate(daysAhead = 3) {
  const date = new Date(Date.now() + (daysAhead * 86400 + 330 * 60) * 1000);
  return date.toISOString().slice(0, 10);
}

const TARGET_DATE = __ENV.SEARCH_DATE || istDate(3);

function thinkTime() {
  if (MODE === "realistic") {
    // 1 to 3 seconds of realistic user think time between requests.
    sleep(1 + Math.random() * 2);
  } else {
    // Closed-loop stress mode (50 ms pause).
    sleep(0.05);
  }
}

export const options = {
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
  const city = CITIES[(__VU + __ITER) % CITIES.length];
  const partySize = PARTY_SIZES[__ITER % PARTY_SIZES.length];
  const res = http.get(
    `${BASE_URL}/api/v1/restaurants/search?city=${city}&date=${TARGET_DATE}&time=19%3A00&partySize=${partySize}`,
    { tags: { endpoint: "search" } },
  );
  check(res, {
    "search status 200": (r) => r.status === 200,
  });
  thinkTime();
}

export function runAutocomplete() {
  const city = CITIES[(__VU + __ITER) % CITIES.length];
  const q = QUERIES[(__VU + __ITER) % QUERIES.length];
  const res = http.get(
    `${BASE_URL}/api/v1/restaurants/autocomplete?city=${city}&q=${encodeURIComponent(q)}`,
    { tags: { endpoint: "autocomplete" } },
  );
  check(res, {
    "autocomplete status 200": (r) => r.status === 200,
  });
  thinkTime();
}
