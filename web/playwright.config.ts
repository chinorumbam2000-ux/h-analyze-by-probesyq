import { defineConfig, devices } from "@playwright/test";

// Browser tests run against the production build (vite preview), as deployed.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["junit", { outputFile: "playwright.junit.xml" }]] : "list",
  use: {
    baseURL: process.env.H_ANALYZE_URL ?? "http://localhost:4173/h-analyze-by-probesyq/",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop-1440", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "laptop-1024", use: { ...devices["Desktop Chrome"], viewport: { width: 1024, height: 768 } } },
    { name: "tablet-820", use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: "phone-390", use: { ...devices["Desktop Chrome"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  webServer: process.env.H_ANALYZE_URL
    ? undefined
    : { command: "npm run preview", url: "http://localhost:4173/h-analyze-by-probesyq/", reuseExistingServer: true, timeout: 60_000 },
});
