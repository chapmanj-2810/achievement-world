import { expect, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox, restoreHunt } from "./fakes";

async function signIn(page: Page) {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
}

const openHunt = (page: Page) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Hunt" }).click();

const openGame = async (page: Page, name: string) => {
  await page.getByRole("link", { name: "Games", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(name) }).click();
};

test("an empty hunt says how to start, and a game added from it becomes the one you're hunting", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await signIn(page);
  await openHunt(page);
  await expect(page).toHaveURL(/\/hunt$/);
  await expect(page).toHaveTitle("Hunt · Achievement World");
  await expect(page.getByRole("heading", { name: "Plan what to hunt next" })).toBeVisible();

  await page.getByRole("button", { name: "Add a game" }).click();
  const picker = page.getByRole("dialog", { name: "Add a game to your hunt" });
  // Only games with something left to get: Gears of War is finished.
  await expect(picker.getByText("Gears of War")).toHaveCount(0);
  await picker.getByRole("searchbox", { name: "Search your games" }).fill("halo");
  await picker.getByRole("button", { name: "Add Halo Infinite to your hunt" }).click();
  await expect(picker.getByText("Added")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "to your hunt" })).toHaveText(
    "Added “Halo Infinite” to your hunt.",
  );
  await picker.getByRole("button", { name: "Close" }).click();

  const now = page.getByRole("region", { name: "Now hunting" });
  await expect(now.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
  await expect(now).toContainText("2 / 4 achievements");
  await expect(now).toContainText("2 achievements and 100 gamerscore to go");
  // Its rarest locked achievement, from the game's list.
  await expect(now).toContainText(
    "The rarest one left, Collector, was unlocked by only 5.0% of gamers.",
  );
  // Kept on this device.
  await page.reload();
  await expect(now.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("adding games and achievements from their pages", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await openGame(page, "Halo Infinite");
  await page.getByRole("button", { name: "Add to hunt" }).click();
  await expect(page.getByRole("button", { name: "Remove from hunt" })).toBeVisible();

  // A locked achievement, from its menu; unlocked ones have nothing left to hunt.
  const collector = page.locator(".achievement", { hasText: "Collector" });
  await collector.getByLabel("More options for Collector").click();
  await collector.getByRole("button", { name: "Add to hunt" }).click();
  await expect(collector.locator(".badge-hunting")).toHaveText("Hunting");
  const firstSteps = page.locator(".achievement", { hasText: "First Steps" });
  await firstSteps.getByLabel("More options for First Steps").click();
  await expect(firstSteps.getByRole("button", { name: "Add to hunt" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // A finished game can't be added.
  await openGame(page, "Gears of War");
  await expect(page.getByRole("heading", { level: 1, name: "Gears of War" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to hunt" })).toHaveCount(0);

  await openHunt(page);
  await expect(
    page
      .getByRole("region", { name: "Now hunting" })
      .getByRole("heading", { name: "Halo Infinite" }),
  ).toBeVisible();
  const upNext = page.getByRole("region", { name: "Up next" });
  await expect(upNext.getByRole("listitem")).toHaveCount(1);
  await expect(upNext.getByRole("listitem")).toContainText("Collector");
  await expect(upNext.getByRole("listitem")).toContainText("Halo Infinite · 5.0% of gamers");
  expect(errors).toEqual([]);
});

test("finished goals collect below, and the rest can be put in order", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await restoreHunt(page);
  await openHunt(page);

  // Gears of War is complete and First Steps is unlocked: both finished, from Xbox's data.
  const finished = page.getByRole("region", { name: "Finished" });
  await expect(finished.getByRole("listitem")).toHaveText([/Gears of War/, /First Steps/]);
  const now = page.getByRole("region", { name: "Now hunting" });
  await expect(now.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
  const upNext = page.getByRole("region", { name: "Up next" });
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["Champion"]);

  // Hunt Champion now: Halo Infinite moves to up next.
  await upNext.getByLabel("More options for Champion").click();
  await upNext.getByRole("button", { name: "Hunt this now" }).click();
  await expect(now.getByRole("heading", { name: "Champion" })).toBeVisible();
  await expect(now).toContainText("NASCAR 09");
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["Halo Infinite"]);
  await expect(page.locator("#hunt-reorder-hint ~ [aria-live]")).toHaveText(
    "Now hunting Champion.",
  );

  // Add another, then reorder up next with the keyboard.
  await page.getByRole("button", { name: "Add a game" }).click();
  await page.getByRole("button", { name: "Add NASCAR 09 to your hunt" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["Halo Infinite", "NASCAR 09"]);
  await upNext.getByRole("button", { name: "Reorder NASCAR 09" }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["NASCAR 09", "Halo Infinite"]);
  await expect(upNext.getByRole("button", { name: "Reorder NASCAR 09" })).toBeFocused();
  await expect(page.locator("#hunt-reorder-hint ~ [aria-live]")).toHaveText(
    "NASCAR 09 moved to place 1 of 2 in up next.",
  );
  await page.reload();
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["NASCAR 09", "Halo Infinite"]);

  // Removing a finished one.
  await finished.getByLabel("More options for Gears of War").click();
  await finished.getByRole("button", { name: "Remove from hunt" }).click();
  await expect(finished.getByRole("listitem")).toHaveText([/First Steps/]);
  expect(errors).toEqual([]);
});

test("dragging up next into a new order", async ({ page, isMobile }) => {
  await signIn(page);
  await restoreHunt(page);
  await openHunt(page);
  await page.getByRole("button", { name: "Add a game" }).click();
  await page.getByRole("button", { name: "Add NASCAR 09 to your hunt" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  const upNext = page.getByRole("region", { name: "Up next" });
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["Champion", "NASCAR 09"]);

  const handle = upNext.getByRole("button", { name: "Reorder NASCAR 09" });
  const box = await handle.boundingBox();
  if (!box) throw new Error("No handle");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isMobile) {
    // Touch: the handle takes the finger (no page scroll), as on a phone.
    await handle.dispatchEvent("pointerdown", {
      pointerId: 1,
      button: 0,
      clientX: x,
      clientY: y,
      isPrimary: true,
    });
    await handle.dispatchEvent("pointermove", {
      pointerId: 1,
      clientX: x,
      clientY: y - 90,
      isPrimary: true,
    });
    await handle.dispatchEvent("pointerup", {
      pointerId: 1,
      clientX: x,
      clientY: y - 90,
      isPrimary: true,
    });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 45, { steps: 5 });
    await page.mouse.move(x, y - 90, { steps: 5 });
    await page.mouse.up();
  }
  await expect(upNext.locator(".hunt-row-name")).toHaveText(["NASCAR 09", "Champion"]);
});
