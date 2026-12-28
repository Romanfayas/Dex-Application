import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

const cached = `${homedir()}/Library/Caches/ms-playwright/chromium-1193/chrome-mac/Chromium.app/Contents/MacOS/Chromium`;

// Real-testnet suite: needs the Sepolia stack running (the testnet app, web :3110 + api :4110). Run: npx playwright test -c sepolia.config.ts
export default defineConfig({
  testDir: "./sepolia",
  timeout: 180_000,
  expect: { timeout: 60_000 },   // Sepolia blocks are ~12s
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.WEB_URL ?? "http://localhost:3110",
    viewport: { width: 1280, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: existsSync(cached) ? { executablePath: cached } : {},
  },
  outputDir: "./test-results-sepolia",
});
