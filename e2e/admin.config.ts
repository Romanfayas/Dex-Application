import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

// Tests for the separate admin console (apps/admin, port 3120). It drives the customer app on 3110 too where needed.
const cached = `${homedir()}/Library/Caches/ms-playwright/chromium-1193/chrome-mac/Chromium.app/Contents/MacOS/Chromium`;

export default defineConfig({
  testDir: "./admin",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.ADMIN_URL ?? "http://localhost:3120",
    viewport: { width: 1280, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: existsSync(cached) ? { executablePath: cached } : {},
  },
  outputDir: "./test-results-admin",
});
