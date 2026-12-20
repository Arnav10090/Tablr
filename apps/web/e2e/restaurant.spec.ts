import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function istDate(daysFromNow: number): string {
  const shifted = new Date(
    Date.now() + (daysFromNow * 86_400 + 330 * 60) * 1000,
  );
  return shifted.toISOString().slice(0, 10);
}

test("renders core restaurant content, offers, policies, FSSAI, and trust badges from data", async ({
  page,
}) => {
  await page.goto("/restaurants/nagpur/nagpur-table-4");
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator(".res-gallery-item")).toHaveCount(5);
  await expect(page.locator("text=FSSAI License:")).toBeVisible();
  await expect(page.locator(".res-map-placeholder")).toBeVisible();
  await expect(
    page.getByRole("link", { name: /get directions/i }),
  ).toHaveAttribute("href", /google\.com\/maps\/dir/);
  await expect(page.locator(".res-open-pill")).toHaveText(
    /Open now|Closed now|Closed today/,
  );
  await expect(page.getByRole("heading", { name: /^offers$/i })).toBeVisible();
  await expect(page.locator(".res-offer-terms").first()).toContainText(
    /Valid on food only/i,
  );
  await expect(
    page.getByRole("heading", { name: /policies & house rules/i }),
  ).toBeVisible();
  await expect(page.locator(".res-policy-grid")).toContainText(
    /₹250 per guest/,
  );
  await expect(page.locator(".res-badges")).toContainText(
    "Instant Confirmation",
  );
  await expect(page.locator(".res-badges")).toContainText("Table Promise");
  await expect(page.locator(".res-badges")).toContainText("Verified Listing");

  // Filter reviews to photo reviews and confirm seeded photo review shows up.
  await page.getByRole("button", { name: /with photos/i }).click();
  await expect(page.locator(".res-review-card")).toHaveCount(1);
  await expect(page.locator(".res-review-photos img").first()).toBeVisible();

  // Request-mode outlet (i=0 -> nagpur-table-1) must not claim Instant Confirmation.
  await page.goto("/restaurants/nagpur/nagpur-table-1");
  await expect(page.locator(".res-badges")).not.toContainText(
    "Instant Confirmation",
  );
  await expect(page.locator(".res-badges")).toContainText("Verified Listing");

  // Low honor-rate outlet (i=4 -> pune-table-5, honorRatePct=94.5%) must not claim Instant Confirmation.
  await page.goto("/restaurants/pune/pune-table-5");
  await expect(page.locator(".res-badges")).not.toContainText(
    "Instant Confirmation",
  );
});

test("booking widget slots match uncached live availability API and checkout stub preserves selection", async ({
  page,
  request,
}) => {
  const date = istDate(3);
  await page.goto(
    `/restaurants/nagpur/nagpur-table-4?date=${date}&partySize=4`,
  );
  const firstSlotHref = await page
    .locator(".bw-desktop-card .bw-slot")
    .first()
    .getAttribute("href");
  expect(firstSlotHref).toContain("/checkout?");
  const checkoutUrl = new URL(firstSlotHref ?? "", "http://127.0.0.1:3000");
  const outletId = checkoutUrl.searchParams.get("outletId");
  expect(outletId).toBeTruthy();

  const apiResponse = await request.get(
    `/api/v1/restaurants/${outletId}/availability?date=${date}&partySize=4`,
  );
  expect(apiResponse.status()).toBe(200);
  expect(apiResponse.headers()["cache-control"]).toBe("no-store, max-age=0");
  const apiBody = (await apiResponse.json()) as {
    status: string;
    slots: { startsAt: string; mode: string }[];
  };
  expect(apiBody.status).toBe("OPEN");
  expect(apiBody.slots.length).toBeGreaterThan(0);

  const renderedCount = await page.locator(".bw-desktop-card .bw-slot").count();
  expect(renderedCount).toBe(apiBody.slots.length);
  expect(checkoutUrl.searchParams.get("partySize")).toBe("4");
  expect(checkoutUrl.searchParams.get("slot")).toBe(apiBody.slots[0]?.startsAt);

  // Navigate to checkout stub and confirm selection is preserved + route is noindex.
  await page.locator(".bw-desktop-card .bw-slot").first().click();
  await expect(page).toHaveURL(/\/checkout\?/);
  await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  await expect(page.locator(".checkout-stub-card")).toContainText("4 guests");

  // Also verify direct SSR HTML of /checkout emits noindex cleanly.
  const ssrCheckout = await request.get(page.url());
  expect(ssrCheckout.status()).toBe(200);
  expect(await ssrCheckout.text()).toContain('content="noindex, nofollow"');
});

test("handles blocked day, fully booked day, and BK-09 window limit with alternatives", async ({
  page,
}) => {
  // Blocked day seeded at istDate(5) on nagpur-table-4.
  await page.goto(
    `/restaurants/nagpur/nagpur-table-4?date=${istDate(5)}&partySize=2`,
  );
  await expect(page.locator(".bw-desktop-card .bw-empty")).toContainText(
    /closed/i,
  );
  await expect(
    page.locator(".bw-desktop-card .bw-alt-list button").first(),
  ).toBeVisible();

  // Fully booked day seeded at istDate(6) on nagpur-table-4.
  await page.goto(
    `/restaurants/nagpur/nagpur-table-4?date=${istDate(6)}&partySize=2`,
  );
  await expect(page.locator(".bw-desktop-card .bw-empty")).toContainText(
    /no tables left/i,
  );
  await page.locator(".bw-desktop-card .bw-alt-list button").first().click();
  await expect(page.locator(".bw-desktop-card .bw-slot").first()).toBeVisible();

  // Beyond 30-day BK-09 booking window.
  await page.goto(
    `/restaurants/nagpur/nagpur-table-4?date=${istDate(45)}&partySize=2`,
  );
  await expect(page.locator(".bw-desktop-card .bw-empty")).toContainText(
    /30 days in advance/i,
  );
});

test("structured data JSON-LD, canonical URL, and Open Graph match visible content", async ({
  page,
}) => {
  await page.goto("/restaurants/nagpur/nagpur-table-4");
  const canonical = await page
    .locator('link[rel="canonical"]')
    .getAttribute("href");
  expect(canonical).toContain("/restaurants/nagpur/nagpur-table-4");
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /.+/,
  );

  const ldText = await page
    .locator('script[type="application/ld+json"]')
    .textContent();
  expect(ldText).toBeTruthy();
  const ld = JSON.parse(ldText ?? "{}") as {
    "@type": string;
    name: string;
    aggregateRating: { ratingValue: number; ratingCount: number };
    review: { reviewBody: string }[];
  };
  expect(ld["@type"]).toBe("Restaurant");
  await expect(page.locator("h1")).toHaveText(ld.name);

  // Visible rating pill matches JSON-LD aggregateRating exactly.
  const ratingPill = await page.locator(".res-rating-pill").innerText();
  expect(ratingPill).toContain(ld.aggregateRating.ratingValue.toFixed(1));
  expect(ratingPill).toContain(String(ld.aggregateRating.ratingCount));

  // Every marked-up review body is visibly rendered on the page.
  const visibleReviewTexts = await page
    .locator(".res-review-card")
    .allInnerTexts();
  expect(ld.review.length).toBe(visibleReviewTexts.length);
  for (const item of ld.review) {
    expect(
      visibleReviewTexts.some((text) => text.includes(item.reviewBody)),
    ).toBe(true);
  }
});

test("gallery lightbox, menu zoom viewer, and booking widget work via keyboard", async ({
  page,
}) => {
  await page.goto("/restaurants/nagpur/nagpur-table-4");

  // Gallery lightbox keyboard control.
  const heroTrigger = page.locator(".res-gallery-item").first();
  await heroTrigger.focus();
  await page.keyboard.press("Enter");
  const lightbox = page.getByRole("dialog", { name: /photo viewer/i });
  await expect(lightbox).toBeVisible();
  await expect(lightbox).toContainText("Photo 1 of 5");
  await page.keyboard.press("ArrowRight");
  await expect(lightbox).toContainText("Photo 2 of 5");
  await page.keyboard.press("ArrowLeft");
  await expect(lightbox).toContainText("Photo 1 of 5");
  await page.keyboard.press("Escape");
  await expect(lightbox).toBeHidden();
  await expect(heroTrigger).toBeFocused();

  // Menu zoom viewer keyboard control.
  const menuTrigger = page.locator(".res-menu-card").first();
  await menuTrigger.focus();
  await page.keyboard.press("Enter");
  const menuDialog = page.getByRole("dialog", { name: /menu zoom viewer/i });
  await expect(menuDialog).toBeVisible();
  await page.getByRole("button", { name: /zoom in menu/i }).click();
  await expect(menuDialog).toContainText("Zoom: 150%");
  await page.keyboard.press("Escape");
  await expect(menuDialog).toBeHidden();

  // Booking widget keyboard control.
  const guestSelect = page.locator("#bw-desk-guests");
  await guestSelect.focus();
  await guestSelect.selectOption("3");
  await expect(
    page.locator(".bw-desktop-card .bw-slot").first(),
  ).toHaveAttribute("href", /partySize=3/);
});

test("mobile viewport renders booking widget as an accessible bottom sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/restaurants/nagpur/nagpur-table-4");
  await expect(page.locator(".bw-mobile-bar")).toBeVisible();
  await page.getByRole("button", { name: /^reserve$/i }).click();
  const sheet = page.locator("#booking-bottom-sheet");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

for (const route of [
  "/restaurants/nagpur/nagpur-table-4",
  "/restaurants/nagpur/nagpur-table-1",
]) {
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
