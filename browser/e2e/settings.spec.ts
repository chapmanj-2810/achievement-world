import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

async function openSettings(page: Page) {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page).toHaveTitle("Settings · Achievement World");
}

const backupFile = (body: unknown) => ({
  name: "achievement-world-backup-Tester-2026-12-04.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(body)),
});

// As the retired Python app's `export-backup` command wrote it.
const FROM_CURRENT_APP = {
  format: "achievement-world-backup",
  version: 1,
  exportedAt: "2026-12-04T09:30:00Z",
  xuid: "2535",
  gamertag: "Tester",
  settings: { alwaysShowSecrets: false, firstXbox: "2026-10" },
  hallOfFame: [
    {
      titleId: "1",
      titleName: "Halo Infinite",
      achievement: {
        id: "2",
        name: "Legendary",
        description: "Legendary: done.",
        gamerscore: 50,
        isUnlocked: true,
        isSecret: false,
        unlockedAt: "2026-11-30T20:00:00Z",
        unlockedByPercent: 0.5,
      },
    },
  ],
};

test("Settings says which version of the app this is", async ({ page }) => {
  await openSettings(page);
  await expect(page.locator(".app-version")).toHaveText(
    /^Version [0-9a-f]{7} · \d{1,2} \w{3} \d{4}$/,
  );
});

test("always showing secrets", async ({ page }) => {
  const errors = collectErrors(page);
  await openSettings(page);
  await page.getByRole("checkbox", { name: /Always show secret achievements/ }).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

  await page.getByRole("link", { name: "Games", exact: true }).click();
  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  const twist = page.locator(".achievement", { hasText: "The Twist" });
  await expect(twist).toContainText("Learn who you really are.");
  await expect(twist.locator(".badge-secret")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reveal" })).toHaveCount(0);

  // Kept on this device, even after signing out.
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("checkbox", { name: /Always show secret/ })).toBeChecked();
  expect(errors).toEqual([]);
});

test("your first Xbox narrows the progress chart", async ({ page }) => {
  await openSettings(page);
  const firstXbox = page.getByRole("group", { name: "When did you get your first Xbox?" });
  // Half an answer is explained, not lost.
  await firstXbox.getByRole("combobox", { name: "Month" }).selectOption("October");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a month and a year, or leave both blank.",
  );
  await firstXbox.getByRole("combobox", { name: "Year" }).selectOption("2026");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.locator(".progress")).toContainText(
    "no earlier than your first Xbox (October 2026).",
  );
});

test("without a first Xbox, the chart says where to tell us", async ({ page }) => {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await page.getByRole("link", { name: "Tell us when you got your first Xbox" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("backing up, and restoring the current app's backup", async ({ page }) => {
  const errors = collectErrors(page);
  await openSettings(page);

  // Restore the file the current app makes: settings and hall of fame come across.
  await page.locator('input[type="file"]').setInputFiles(backupFile(FROM_CURRENT_APP));
  await expect(page.locator(".backup-outcome")).toHaveText(
    "Restored your settings and added 1 achievement to your hall of fame.",
  );
  await expect(page.getByRole("combobox", { name: "Month" })).toHaveValue("10");
  await expect(page.getByRole("combobox", { name: "Year" })).toHaveValue("2026");
  // Restoring again changes nothing.
  await page.locator('input[type="file"]').setInputFiles(backupFile(FROM_CURRENT_APP));
  await expect(page.locator(".backup-outcome")).toHaveText(
    "Restored your settings. Your hall of fame already had everything in the backup.",
  );

  // Download a backup: the same, from this version.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download a backup" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^achievement-world-backup-Tester-\d{4}-\d\d-\d\d\.json$/,
  );
  const saved = JSON.parse(await readFile(await file.path(), "utf8"));
  expect(saved).toMatchObject({
    format: "achievement-world-backup",
    xuid: "2535",
    gamertag: "Tester",
    settings: { alwaysShowSecrets: false, firstXbox: "2026-10" },
  });
  expect(
    saved.hallOfFame.map((e: { achievement: { name: string } }) => e.achievement.name),
  ).toEqual(["Legendary"]);

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page.locator(".hall-of-fame .ach-card-hof h3")).toHaveText(["Legendary"]);
  expect(errors).toEqual([]);
});

test("a wrong file is explained", async ({ page }) => {
  await openSettings(page);
  const restore = (body: unknown) =>
    page.locator('input[type="file"]').setInputFiles(backupFile(body));
  await restore({ hello: "world" });
  await expect(page.getByRole("alert")).toHaveText("That isn't an Achievement World backup file.");
  await restore({ ...FROM_CURRENT_APP, xuid: "9999", gamertag: "Someone" });
  await expect(page.getByRole("alert")).toHaveText(
    "This backup is for Someone's Xbox account. Sign in as them to restore it.",
  );
  await expect(page.getByRole("combobox", { name: "Year" })).toHaveValue("");
});

test("restored tags show straight away, on newer and Xbox 360 games", async ({ page }) => {
  const errors = collectErrors(page);
  await openSettings(page);
  await page.locator('input[type="file"]').setInputFiles(
    backupFile({
      ...FROM_CURRENT_APP,
      tags: {
        "1": { "3": ["multiplayer", "dlc"] }, // Halo Infinite: Collector
        "1161889913": { "2": ["coop"] }, // NASCAR 09 (Xbox 360): Champion
      },
    }),
  );
  await expect(
    page.getByRole("status").filter({ hasText: "Added tags to 2 achievements." }),
  ).toBeVisible();

  // No reload: straight to the games, as you would.
  await page.getByRole("link", { name: "Games", exact: true }).click();
  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  await expect(page.locator(".achievement", { hasText: "Collector" }).locator(".tags")).toHaveText(
    "Your tags: MultiplayerDLC",
  );
  await expect(page.locator(".list-controls .dropdown summary")).toHaveText(
    "Filter by your tags: All tags",
  );
  await page.goBack();
  await page.getByRole("link", { name: /NASCAR 09/ }).click();
  await expect(page.locator(".achievement", { hasText: "Champion" }).locator(".tags")).toHaveText(
    "Your tags: Offline Co-op",
  );

  // And kept.
  await page.reload();
  await expect(page.locator(".achievement", { hasText: "Champion" }).locator(".tags")).toHaveText(
    "Your tags: Offline Co-op",
  );
  // Reloading cancels any picture searches still going, which Safari reports as "access
  // control" errors. Anything else is a real error.
  expect(errors.filter((error) => !error.includes("due to access control checks"))).toEqual([]);
});
