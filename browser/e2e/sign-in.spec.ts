import { expect, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

test("sign in, stay signed in, sign out", async ({ page }) => {
  const errors = collectErrors(page);
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  await expect(page.locator(".topbar .gamertag")).toHaveText("Tester");
  expect(new URL(page.url()).search).toBe(""); // the sign-in code isn't left in the address bar

  // Everything is saved in this browser, so a reload goes straight back in.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" }).first()).toBeVisible();

  // Including any Content Security Policy violations.
  expect(errors).toEqual([]);
});

test("before signing in, the page shows what the app does, and any of its buttons signs in", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Every Xbox achievement you've earned, in one place.",
    }),
  ).toBeVisible();
  for (const name of ["All your games", "Your rarest achievements", "How far you've come"]) {
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  }
  await expect(page.getByText("We never see your password.").first()).toBeVisible();

  // The examples are to look at: shown, but not links to follow or read out as your own.
  const examples = page.locator(".landing-example").first();
  await expect(examples.locator(".game-card")).not.toHaveCount(0);
  await expect(page.getByRole("link", { name: /Halo 3/ })).toHaveCount(0);
  await expect(page.locator(".landing-wall")).toHaveAttribute("inert", "");
  // The rarest examples show what each is worth.
  await expect(page.locator(".landing-example .ach-card .gs")).toHaveText([
    "Gamerscore50",
    "Gamerscore50",
    "Gamerscore10",
  ]);
  // Every tile behind the banner is a different game, the examples among them.
  const wall = await page.locator(".landing-wall .game-card h3").allTextContents();
  expect(new Set(wall).size).toBe(wall.length);
  expect(wall).toEqual(
    expect.arrayContaining(["Halo 3", "Gears of War", "Forza Horizon 5", "Fable II"]),
  );

  // Real game art, and the words on each tile kept inside its padding.
  await expect(examples.locator("img.art-image")).not.toHaveCount(0);
  const insets = await examples.locator(".game-card:visible").evaluateAll((cards) =>
    cards.map((card) => {
      const box = card.getBoundingClientRect();
      const figures = card.querySelector(".figures")?.getBoundingClientRect();
      return figures ? Math.min(figures.left - box.left, box.right - figures.right) : -1;
    }),
  );
  for (const inset of insets) expect(inset).toBeGreaterThanOrEqual(8);
  // One new game and one from the Xbox 360, however narrow the screen.
  await expect(examples.locator(".game-card:visible .badge")).toContainText(["Xbox", "Xbox 360"]);
  await expect(page.getByRole("link", { name: '"Game Content Usage Rules"' })).toBeVisible();

  // Nothing spills off the side, however narrow the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  // The button at the top of the screen signs in, as do the two on the page.
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toHaveCount(2);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with Microsoft" }).last().click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a cancelled sign-in is explained", async ({ page }) => {
  await fakeMicrosoftAndXbox(page, { cancel: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("alert")).toHaveText("Sign-in was cancelled.");
});

test("the site sends its security headers", async ({ request }) => {
  const response = await request.get("/");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("the relay turns away other websites and other services", async ({ request }) => {
  const otherSite = await request.get("/relay/profile.xboxlive.com/x", {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  expect(otherSite.status()).toBe(403);
  const otherService = await request.get("/relay/example.com/x");
  expect(otherService.status()).toBe(400);
});
