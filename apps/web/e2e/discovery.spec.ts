import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function istDate(daysFromNow = 3): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

test("search by cuisine shows matching restaurants", async ({ page }) => {
  await page.goto("/search?city=nagpur&cuisine=South+Indian");
  await expect(
    page.getByRole("heading", { name: /restaurants in nagpur/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /restaurant/i }).first(),
  ).toBeVisible();
  await expect(page.locator(".restaurant-card").first()).toContainText(
    /South Indian/i,
  );
});

test("dish and collection queries search seeded listing data", async ({
  page,
}) => {
  await page.goto("/search?city=nagpur&q=misal");
  await expect(page.locator(".restaurant-card").first()).toContainText(
    "Maharashtrian",
  );
  await page.goto("/search?city=nagpur&q=weeknight");
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
});

test("autocomplete API returns matches with bounded cache headers", async ({
  request,
}) => {
  const response = await request.get(
    "/api/v1/restaurants/autocomplete?city=nagpur&q=misal",
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("s-maxage=15");
  expect(response.headers()["cache-control"]).toContain(
    "stale-while-revalidate=15",
  );
  const body = (await response.json()) as {
    results: { label: string; kind: string }[];
  };
  expect(body.results.length).toBeGreaterThan(0);
  expect(
    body.results.some((entry) =>
      /maharashtrian|misal/i.test(`${entry.label} ${entry.kind}`),
    ),
  ).toBe(true);

  const invalid = await request.get(
    "/api/v1/restaurants/autocomplete?city=nagpur&q=",
  );
  expect(invalid.status()).toBe(400);
});

test("discovery availability API returns bookable slots and cache headers", async ({
  request,
}) => {
  const date = istDate();
  const response = await request.get(
    `/api/v1/restaurants/search?city=nagpur&date=${date}&time=19%3A00&partySize=2`,
  );
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("s-maxage=15");
  expect(response.headers()["cache-control"]).toContain(
    "stale-while-revalidate=15",
  );
  expect(["HIT", "COALESCED", "MISS", "BYPASS"]).toContain(
    response.headers()["x-cache"],
  );
  const body = (await response.json()) as {
    items: { nextSlots: string[] }[];
    pageSize: number;
    total: number;
  };
  expect(body.pageSize).toBe(20);
  expect(body.total).toBeGreaterThan(0);
  expect(body.items.length).toBeGreaterThan(0);
  for (const item of body.items) {
    expect(item.nextSlots.length).toBeGreaterThan(0);
  }

  const invalid = await request.get(
    `/api/v1/restaurants/search?city=nagpur&date=${date}&partySize=25`,
  );
  expect(invalid.status()).toBe(400);
});

test("shareable search URL rounds precise coordinates to 2 decimals", async ({
  page,
}) => {
  await page.goto(
    "/search?city=nagpur&lat=21.145823&lon=79.088156&sort=distance",
  );
  const url = new URL(page.url());
  expect(url.searchParams.get("lat")).toBe("21.15");
  expect(url.searchParams.get("lon")).toBe("79.09");
  await expect(page.locator(".restaurant-card").first()).toBeVisible();
});

test("date and party size return only available outlets", async ({ page }) => {
  await page.goto(
    `/search?city=nagpur&date=${istDate()}&time=19%3A00&partySize=2`,
  );
  const cards = page.locator(".restaurant-card");
  await expect(cards.first()).toBeVisible();
  for (let index = 0; index < (await cards.count()); index += 1) {
    await expect(cards.nth(index).locator(".slot-row a").first()).toBeVisible();
  }
});

test("shareable query URL reproduces the same results", async ({ page }) => {
  const url = `/search?city=pune&q=Indian&sort=rating&date=${istDate()}&partySize=4`;
  await page.goto(url);
  const firstResult = await page
    .locator(".restaurant-card h2")
    .first()
    .innerText();
  await page.goto("/");
  await page.goto(url);
  await expect(page.locator(".restaurant-card h2").first()).toHaveText(
    firstResult,
  );
});

test("filter URLs are crawlable but marked noindex", async ({
  page,
  request,
}) => {
  await page.goto("/search?city=nagpur&price=budget");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).not.toContain("Disallow: /search");
});

test("empty search offers ways to relax filters", async ({ page }) => {
  await page.goto("/search?city=nagpur&q=zzzxxyy-unfindable");
  await expect(
    page.getByRole("heading", { name: /no tables found/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /relax filters/i }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /explore a nearby city/i }),
  ).toBeVisible();
});

test("autocomplete supports keyboard-only interaction", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const combobox = page.getByRole("combobox", {
    name: /restaurant, cuisine, dish or area/i,
  });
  await expect(combobox).toBeFocused();
  await page.keyboard.type("south ind");
  const option = page.getByRole("option", { name: /south indian/i }).first();
  await expect(option).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(combobox).toHaveValue(/South Indian/i);
});

for (const route of ["/", "/search?city=nagpur", "/nagpur/restaurants"]) {
  test(`axe accessibility check ${route}`, async ({ page }) => {
    await page.goto(route);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = results.violations.filter((violation) =>
      ["serious", "critical"].includes(violation.impact ?? ""),
    );
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });
}
