import { expect, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

test("About and privacy is open to everyone, from the footer", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("/");
  // Said once on the sign-in page, in the notice its game art needs, not again below it.
  await expect(page.locator(".landing-notice")).toContainText(
    "not endorsed by or affiliated with Microsoft",
  );
  await expect(page.locator(".site-footer")).not.toContainText("Not affiliated");
  await page.getByRole("link", { name: "About and privacy" }).click();

  await expect(page).toHaveURL(/\/about$/);
  await expect(page).toHaveTitle("About and privacy · Achievement World");
  await expect(page.getByRole("heading", { name: "Your privacy" })).toBeVisible();
  await expect(page.getByRole("link", { name: '"Game Content Usage Rules"' })).toHaveAttribute(
    "href",
    "https://www.xbox.com/en-GB/developers/rules",
  );
  await expect(
    page.getByRole("link", { name: "Microsoft's apps and services page" }),
  ).toHaveAttribute("href", "https://account.live.com/consent/Manage");
  await expect(page.locator(".site-footer")).toHaveCount(0); // it's this page

  await expect(page.getByRole("link", { name: "accessibility statement" })).toHaveAttribute(
    "href",
    "https://github.com/chapmanj-2810/achievement-world/blob/main/ACCESSIBILITY.md",
  );
  await expect(page.getByRole("link", { name: "report an accessibility problem" })).toHaveAttribute(
    "href",
    "https://github.com/chapmanj-2810/achievement-world/issues/new?template=accessibility.yml",
  );
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("signed in, every page has the footer", async ({ page }) => {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  await expect(page.locator(".site-footer")).toContainText(
    "Not affiliated with Microsoft or Xbox.",
  );
  await page.getByRole("link", { name: "About and privacy" }).click();
  await expect(page.getByRole("heading", { name: "About and privacy" })).toBeVisible();
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
});
