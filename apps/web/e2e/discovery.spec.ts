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

test("autocomplete API stays within its p95 budget", async ({ request }) => {
  const durations: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const start = performance.now();
    const response = await request.get(
      "/api/v1/restaurants/autocomplete?city=nagpur&q=misal",
    );
    expect(response.ok()).toBe(true);
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  expect(durations[Math.ceil(durations.length * 0.95) - 1]).toBeLessThan(200);
});

test("discovery availability query stays within its p95 budget", async ({
  request,
}) => {
  const date = istDate();
  const durations: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const start = performance.now();
    const response = await request.get(
      `/api/v1/restaurants/search?city=nagpur&date=${date}&time=19%3A00&partySize=2`,
    );
    expect(response.ok()).toBe(true);
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  expect(durations[Math.ceil(durations.length * 0.95) - 1]).toBeLessThan(300);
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
