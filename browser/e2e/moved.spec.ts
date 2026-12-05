import { expect, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

// The old address is played here by this test site, so the move can be tried anywhere.
const OLD = "https://achievement-world.pages.dev";

test("the old address sends you to the new one, unless you have things saved there", async ({
  page,
  baseURL,
}) => {
  const errors = collectErrors(page);
  await page.context().route(`${OLD}/**`, async (route) => {
    const url = new URL(route.request().url());
    // A request still on its way when the test ends has nowhere to go: fine.
    await route
      .fetch({ url: `${baseURL}${url.pathname}${url.search}` })
      .then((response) => route.fulfill({ response }))
      .catch(() => {});
  });
  await page
    .context()
    .route("https://achievementworld.app/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>The new address</h1>" }),
    );

  // Nothing saved here: straight to the same page at the new address.
  await page.goto(`${OLD}/games/123`);
  await page.waitForURL("https://achievementworld.app/games/123");
  await expect(page.locator("h1")).toHaveText("The new address");

  // Tags saved here: you stay, and are told how to bring them across.
  await page.goto(`${OLD}/?stay=1`);
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const open = indexedDB.open("keyval-store");
        open.onsuccess = () => {
          const saving = open.result.transaction("keyval", "readwrite");
          saving.objectStore("keyval").put({ multiplayer: ["1:1"] }, "achievement-tags");
          saving.oncomplete = () => done();
        };
      }),
  );
  await page.goto(`${OLD}/`);
  await expect(page.locator(".moved-note")).toContainText("moved to achievementworld.app");
  expect(page.url()).toBe(`${OLD}/`);

  // Signing in there finishes there, rather than being sent away halfway.
  await fakeMicrosoftAndXbox(page.context());
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  expect(new URL(page.url()).origin).toBe(OLD);

  await page.locator(".moved-note").getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the new address doesn't mention the move", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" }).first()).toBeVisible();
  await expect(page.locator(".moved-note")).toHaveCount(0);
});
