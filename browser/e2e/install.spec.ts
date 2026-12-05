import { expect, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

test("can be added to a home screen", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({
    name: "Achievement World",
    short_name: "Achievement World",
    start_url: "/",
    display: "standalone",
  });
  for (const icon of [...manifest.icons, { src: "/apple-touch-icon.png" }]) {
    const response = await request.get(icon.src);
    expect(response.headers()["content-type"]).toBe("image/png");
  }
});

// The live site lets browsers keep files for hours without asking for a newer copy, so a file
// a new version changes must get a new name each version (Vite's /assets/), or a new page can
// be shown with an old stylesheet.
test("the stylesheet and Mythic pictures get a new name each version", async ({ page }) => {
  await page.goto("/");
  const sheets = await page
    .locator('link[rel="stylesheet"]')
    .evaluateAll((links) => links.map((link) => new URL((link as HTMLLinkElement).href).pathname));
  expect(sheets.length).toBeGreaterThan(0);
  for (const sheet of sheets) expect(sheet).toMatch(/^\/assets\//);
  const mythic = page.locator(".mythic-emblem, .mythic-laurels");
  await expect(mythic.first()).toBeVisible();
  for (const src of await mythic.evaluateAll((imgs) =>
    imgs.map((img) => new URL((img as HTMLImageElement).src).pathname),
  ))
    expect(src).toMatch(/^\/assets\//);
});

test.describe("offline", () => {
  test.use({ serviceWorkers: "allow" });

  async function savedForOffline(page: Page) {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const keys = await (await caches.open("shell")).keys();
          return keys.some((k) => new URL(k.url).pathname.startsWith("/assets/"));
        }),
      )
      .toBe(true);
  }

  test("the app itself opens without a connection", async ({ page, context }) => {
    await page.goto("/");
    await savedForOffline(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Sign in with Microsoft" }).first(),
    ).toBeDisabled();
    await expect(
      page.getByText("You're offline. Connect to the internet to sign in."),
    ).toBeVisible();
    await context.setOffline(false);
    await expect(
      page.getByRole("button", { name: "Sign in with Microsoft" }).first(),
    ).toBeEnabled();
  });

  test("what you've seen still opens without a connection", async ({
    page,
    context,
    browserName,
  }) => {
    // Playwright can't fake Microsoft and Xbox for a page a service worker looks after in
    // Safari's engine, so this one runs in Chrome. The app itself opens offline in both.
    test.skip(browserName === "webkit", "Fakes can't reach a service worker's page in WebKit");
    const errors = collectErrors(page);
    await fakeMicrosoftAndXbox(context);
    await page.goto("/");
    await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
    await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
    await savedForOffline(page);
    await page.getByRole("link", { name: /Halo Infinite/ }).click();
    await expect(page.locator(".achievement", { hasText: "Legendary" })).toBeVisible();

    await context.setOffline(true);
    await context.unrouteAll(); // the fake Xbox would still answer
    await page.reload();
    await expect(page.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
    await expect(page.locator(".achievement", { hasText: "Legendary" })).toBeVisible();
    await expect(page.locator(".offline-note")).toContainText(
      "You're offline. Showing what's saved on this device, from",
    );
    await expect(page.getByRole("button", { name: "Refresh" })).toBeDisabled();
    // The icons are part of the app, so they still draw.
    const icon = page.getByRole("button", { name: "Refresh" }).locator("use");
    expect(
      await icon.evaluate((use) => (use as SVGGraphicsElement).getBBox().width),
    ).toBeGreaterThan(0);

    // A game you haven't opened isn't there yet, and says why.
    await page.getByRole("link", { name: "All games" }).click();
    await page.getByRole("link", { name: /Gears of War/ }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "You're offline, and this game hasn't been opened on this device yet.",
    );
    // Your profile and settings are on the device.
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Profile" })
      .click();
    await expect(page.getByRole("heading", { name: "Hall of fame" })).toBeVisible();

    await context.setOffline(false);
    await expect(page.locator(".offline-note")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
    // Only the expected failures: requests that couldn't get through while offline.
    expect(
      errors.filter(
        (e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource|network|Load failed/i.test(e),
      ),
    ).toEqual([]);
  });
});
