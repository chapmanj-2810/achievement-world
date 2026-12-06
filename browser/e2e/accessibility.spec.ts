import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { fakeMicrosoftAndXbox, restoreHunt } from "./fakes";

// Scans each page with axe, the standard automated accessibility checker, against the
// WCAG 2.2 AA rules, in light and dark. It catches problems like missing labels and text
// too faint to read; it can't tell whether the page makes sense, so look and listen too
// (see ACCESSIBILITY.md).

const signIn = async (page: Page) => {
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
};

const PAGES: { name: string; open: (page: Page) => Promise<void> }[] = [
  { name: "sign-in", open: async () => {} },
  {
    name: "about",
    open: (page) => page.getByRole("link", { name: "About and privacy" }).click(),
  },
  {
    name: "games",
    open: async (page) => {
      await signIn(page);
      await expect(page.getByRole("link", { name: /Halo Infinite/ })).toBeVisible();
    },
  },
  {
    name: "game",
    open: async (page) => {
      await signIn(page);
      await page.getByRole("link", { name: /Halo Infinite/ }).click();
      await expect(page.locator(".achievement-list")).toBeVisible();
    },
  },
  {
    name: "profile",
    open: async (page) => {
      await signIn(page);
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Profile" })
        .click();
      await expect(page.locator(".timeline svg")).toBeVisible();
    },
  },
  {
    name: "empty hunt",
    open: async (page) => {
      await signIn(page);
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Hunt" })
        .click();
      await expect(page.getByRole("heading", { name: "Plan what to hunt next" })).toBeVisible();
    },
  },
  {
    name: "hunt",
    open: async (page) => {
      await signIn(page);
      await restoreHunt(page);
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Hunt" })
        .click();
      await expect(page.locator(".hunt-rarest")).toBeVisible();
    },
  },
  {
    name: "add to hunt",
    open: async (page) => {
      await signIn(page);
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Hunt" })
        .click();
      await page.getByRole("button", { name: "Add to hunt" }).click();
      await page.getByRole("searchbox", { name: "Search for a game" }).fill("halo");
      await expect(page.getByText("No other games with achievements match")).toBeVisible();
    },
  },
  {
    name: "add achievements to hunt",
    open: async (page) => {
      await signIn(page);
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Hunt" })
        .click();
      await page.getByRole("button", { name: "Add to hunt" }).click();
      await page.getByRole("button", { name: "Choose achievements in Halo Infinite" }).click();
      await expect(page.getByRole("button", { name: "Add Collector to your hunt" })).toBeVisible();
    },
  },
  {
    name: "settings",
    open: async (page) => {
      await signIn(page);
      await page.getByRole("link", { name: "Settings" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    },
  },
];

for (const scheme of ["light", "dark"] as const) {
  for (const { name, open } of PAGES) {
    test(`the ${name} page passes the accessibility checks (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await fakeMicrosoftAndXbox(page);
      await page.goto("/");
      await open(page);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const problems = results.violations.map(
        (v) =>
          `${v.id}: ${v.help}\n${v.nodes.map((n) => `  ${n.target.join(" ")}: ${n.failureSummary}`).join("\n")}`,
      );
      expect(problems, problems.join("\n")).toEqual([]);
    });
  }
}
