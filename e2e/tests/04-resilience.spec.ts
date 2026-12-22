import { expect, test } from "@playwright/test";
import { connectDemoWallet, num } from "./helpers";

// Plan principle: the chain is the source of truth. The swap must keep working when the backend is down.
test("swap still quotes and executes with the backend API completely down", async ({ page }) => {
  await page.route(/127\.0\.0\.1:4110|localhost:4110/, (r) => r.abort());
  await page.goto("/swap");
  await connectDemoWallet(page);
  // chart area degrades gracefully instead of crashing
  await expect(page.getByTestId("swap-card")).toBeVisible();
  await page.getByTestId("swap-amount-in").fill("0.25");
  await expect(page.getByTestId("swap-amount-out")).toHaveText(/[1-9]/, { timeout: 20_000 });
  await page.getByTestId("swap-action").click();
  await page.getByTestId("swap-confirm").click();
  await expect(page.getByTestId("swap-success")).toBeVisible();
  expect(num(await page.getByTestId("swap-received").textContent())).toBeGreaterThan(800);
  await expect(page.getByTestId("health-badge")).toContainText("API offline");
});

test("analytics pages show a clear error (not a blank screen) when the API is down", async ({ page }) => {
  await page.route(/127\.0\.0\.1:4110|localhost:4110/, (r) => r.abort());
  await page.goto("/explore");
  await expect(page.getByText(/Analytics are unavailable/)).toBeVisible();
  await page.goto("/pools");
  await expect(page.getByText(/Could not load pools/)).toBeVisible();
});
