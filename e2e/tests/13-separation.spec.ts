import { expect, test } from "@playwright/test";
import { API } from "./helpers";

// The admin console is a separate app (apps/admin, port 3120). The customer app must contain none of it.
test.describe("admin is separate from the customer app", () => {
  test("customer app has no /admin page, no admin link and no admin wallet option", async ({ page }) => {
    const res = await page.goto("/admin");
    expect(res?.status()).toBe(404);
    for (const p of ["/admin/farms", "/admin/tokens", "/admin/audit"]) expect((await page.goto(p))?.status(), p).toBe(404);

    await page.goto("/");
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /admin/i })).toHaveCount(0);
    await page.getByTestId("rk-connect-button").click();
    await expect(page.getByRole("button", { name: "Demo Wallet" })).toBeVisible();
    await expect(page.getByRole("button", { name: /admin/i })).toHaveCount(0);        // no way to sign in as an admin from here
  });

  test("the customer app's page source never mentions the admin console", async ({ request }) => {
    for (const p of ["/", "/farms", "/launch", "/portfolio"]) {
      const html = await (await request.get(p)).text();
      expect(html.toLowerCase(), p).not.toContain("operator console");
      expect(html, p).not.toMatch(/\/v1\/admin/);
    }
  });

  test("the API's admin routes stay locked no matter which app calls them", async ({ request }) => {
    const r = await request.get(`${API}/v1/admin/overview`, { headers: { origin: "http://localhost:3110" } });
    expect(r.status()).toBe(401);
  });
});
