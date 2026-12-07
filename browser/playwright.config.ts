import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  // GitHub's machines are slower and busier, and now and then a test trips on timing there
  // that never shows here. One retry there keeps that from failing a PR, but it's still
  // reported as flaky, and the retry records a trace (kept with the run) to see why.
  retries: process.env.CI ? 1 : 0,
  // The service worker is off except where a test turns it on (install.spec.ts): it would
  // fetch pictures itself, out of reach of the tests' fake Xbox.
  use: { baseURL: `http://localhost:${PORT}`, serviceWorkers: "block", trace: "on-first-retry" },
  projects: [
    {
      name: "desktop",
      // Your own Chrome locally; Playwright's Chromium on GitHub's machines.
      use: { ...devices["Desktop Chrome"], ...(process.env.CI ? {} : { channel: "chrome" }) },
    },
    {
      name: "phone",
      use: { ...devices["Pixel 7"], ...(process.env.CI ? {} : { channel: "chrome" }) },
    },
    // Safari's engine, on a Mac and an iPhone.
    { name: "safari", use: { ...devices["Desktop Safari"] } },
    { name: "iphone", use: { ...devices["iPhone 15"] } },
  ],
  // The built site, served the way Cloudflare Pages serves it (security headers, relay).
  webServer: {
    command: `npx vite build && npx wrangler pages dev --port ${PORT} --ip 127.0.0.1`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
