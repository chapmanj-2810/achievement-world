import { expect, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

test("sign in, stay signed in, sign out", async ({ page }) => {
  const errors = collectErrors(page);
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();
  await expect(page.locator(".topbar .gamertag")).toHaveText("Tester");
  expect(new URL(page.url()).search).toBe(""); // the sign-in code isn't left in the address bar

  // Everything is saved in this browser, so a reload goes straight back in.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();

  // Including any Content Security Policy violations.
  expect(errors).toEqual([]);
});

test("a cancelled sign-in is explained", async ({ page }) => {
  await fakeMicrosoftAndXbox(page, { cancel: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).click();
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
