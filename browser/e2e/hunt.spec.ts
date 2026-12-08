import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  collectErrors,
  fakeMicrosoftAndXbox,
  HUNT_BACKUP,
  holdDatabase,
  LEGACY_ACHIEVEMENTS,
  MODERN_ACHIEVEMENTS,
  restoreHunt,
  TITLE_HISTORY,
} from "./fakes";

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

  await page.getByRole("button", { name: "Add to hunt" }).click();
  const picker = page.getByRole("dialog", { name: "Add to your hunt" });
  // Only games with something left to get: Gears of War is finished.
  await expect(picker.getByText("Gears of War")).toHaveCount(0);
  await picker.getByRole("searchbox", { name: "Search for a game" }).fill("halo");
  await picker.getByRole("button", { name: "Add Halo Infinite to your hunt" }).click();
  await expect(picker.getByText("Added")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "to your hunt" })).toHaveText(
    "Added “Halo Infinite” to your hunt.",
  );
  await picker.getByRole("button", { name: "Close" }).click();

  const now = page.locator('[aria-current="step"]');
  await expect(now.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
  await expect(now).toContainText("2 / 4 achievements");
  await expect(page.getByRole("heading", { level: 1, name: "Hunt" })).toBeAttached();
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
  await page.getByRole("button", { name: "Hunt this game" }).click();
  await expect(page.getByRole("button", { name: "Remove from hunt" })).toBeVisible();

  // A locked achievement, from its menu; unlocked ones have nothing left to hunt.
  const collector = page.locator(".achievement", { hasText: "Collector" });
  await collector.getByLabel("More options for Collector").click();
  await collector.getByRole("button", { name: "Hunt", exact: true }).click();
  await expect(collector.locator(".badge-hunting")).toHaveText("Hunting");
  const firstSteps = page.locator(".achievement", { hasText: "First Steps" });
  await firstSteps.getByLabel("More options for First Steps").click();
  await expect(firstSteps.getByRole("button", { name: "Hunt", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // A finished game can't be added.
  await openGame(page, "Gears of War");
  await expect(page.getByRole("heading", { level: 1, name: "Gears of War" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hunt this game" })).toHaveCount(0);

  await openHunt(page);
  await expect(
    page.locator('[aria-current="step"]').getByRole("heading", { name: "Halo Infinite" }),
  ).toBeVisible();
  const upNext = page.locator(".journey");
  await expect(upNext.locator(".stop.is-ahead")).toHaveCount(1);
  await expect(upNext.locator(".stop.is-ahead")).toContainText("Collector");
  await expect(upNext.locator(".stop.is-ahead")).toContainText("Halo Infinite · 5.0% of gamers");
  expect(errors).toEqual([]);
});

test("finished goals collect below, and the rest can be put in order", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await restoreHunt(page);
  await openHunt(page);

  // Gears of War is complete and First Steps is unlocked: both finished, from Xbox's data.
  const finished = page.locator(".journey");
  await expect(finished.locator(".stop.is-behind")).toHaveText([/Gears of War/, /First Steps/]);
  const now = page.locator('[aria-current="step"]');
  await expect(now.getByRole("heading", { name: "Halo Infinite" })).toBeVisible();
  await expect(now.getByRole("heading", { name: "You are here" })).toBeVisible();
  // Behind it, the game's store screenshot, as on its page; a row's is asked for smaller.
  await expect(now.locator(".tile-backdrop.is-loaded img")).toHaveAttribute(
    "src",
    "https://store-images.s-microsoft.com/image/shot?w=1600",
  );
  await expect(
    finished.locator(".stop", { hasText: "First Steps" }).locator(".tile-backdrop img"),
  ).toHaveAttribute("src", "https://store-images.s-microsoft.com/image/shot?w=800");
  // Halo Infinite: 100 of its 200 gamerscore, so past the 25% and 50% checkpoints.
  // "50G away" is shown; screen readers hear the passed count and "50 gamerscore" instead.
  await expect(now.locator(".trail-note")).toHaveText(
    "2 of 3 checkpoints passed. 50G gamerscore away from the next checkpoint.",
  );
  const upNext = page.locator(".journey");
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText(["Champion"]);

  // Hunt Champion now: Halo Infinite moves to up next.
  await upNext.getByLabel("More options for Champion").click();
  await upNext.getByRole("button", { name: "Hunt this now" }).click();
  await expect(now.getByRole("heading", { name: "Champion" })).toBeVisible();
  await expect(now).toContainText("NASCAR 09");
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText(["Halo Infinite"]);
  await expect(page.locator("#hunt-reorder-hint ~ [aria-live]")).toHaveText(
    "Now hunting Champion.",
  );
  // A game ahead shows its figures, not just its bar.
  const halo = upNext.locator(".stop.is-ahead", { hasText: "Halo Infinite" });
  await expect(halo).toContainText("2 / 4 achievements");
  await expect(halo).toContainText("100 / 200");

  // Add another, then reorder up next with the keyboard.
  await page.getByRole("button", { name: "Add to hunt" }).click();
  await page.getByRole("button", { name: "Add NASCAR 09 to your hunt" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "Halo Infinite",
    "NASCAR 09",
  ]);
  const handle = upNext.getByRole("button", { name: "Reorder NASCAR 09" });
  await handle.focus();
  await expect(handle).toBeFocused(); // so the key below goes to it
  await holdDatabase(page); // busy, as on a phone, so the new order can't be saved yet
  await page.keyboard.press("ArrowUp");
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "NASCAR 09",
    "Halo Infinite",
  ]);
  await expect(upNext.getByRole("button", { name: "Reorder NASCAR 09" })).toBeFocused();
  await expect(page.locator("#hunt-reorder-hint ~ [aria-live]")).toHaveText(
    "NASCAR 09 moved to stop 1 of 2 ahead.",
  );
  // A reload straight after (pulling down to refresh, say) still finds the new order.
  await expect(page.locator(".journey-section")).toHaveAttribute("aria-busy", "true");
  await page.reload();
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "NASCAR 09",
    "Halo Infinite",
  ]);

  // Removing a finished one.
  await finished.getByLabel("More options for Gears of War").click();
  await finished.getByRole("button", { name: "Remove from hunt" }).click();
  await expect(finished.locator(".stop.is-behind")).toHaveText([/First Steps/]);
  expect(errors).toEqual([]);
});

test("dragging up next into a new order", async ({ page, isMobile }) => {
  await signIn(page);
  await restoreHunt(page);
  await openHunt(page);
  await page.getByRole("button", { name: "Add to hunt" }).click();
  await page.getByRole("button", { name: "Add NASCAR 09 to your hunt" }).click();
  await page.getByRole("button", { name: "Close" }).click();
  const upNext = page.locator(".journey");
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "Champion",
    "NASCAR 09",
  ]);

  const handle = upNext.getByRole("button", { name: "Reorder NASCAR 09" });
  await handle.scrollIntoViewIfNeeded(); // the path's taller than the window
  const box = await settledBox(handle);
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
  await expect(upNext.locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "NASCAR 09",
    "Champion",
  ]);
});

/**
 * Where something is once it's stopped moving: pictures and figures still loading can shift
 * the rows, and a drag from where the handle was would miss it.
 */
async function settledBox(locator: Locator) {
  let last: Awaited<ReturnType<Locator["boundingBox"]>> = null;
  for (let tries = 0; tries < 50; tries++) {
    const box = await locator.boundingBox();
    if (box && JSON.stringify(box) === JSON.stringify(last)) return box;
    last = box;
    await locator.page().waitForTimeout(100);
  }
  throw new Error("It never stopped moving");
}

/**
 * A made-up Xbox store search, as the relay passes it back: Moss Garden has achievements;
 * Pocket Kettle has none. The rest shouldn't be offered.
 */
async function fakeStore(page: Page) {
  const product = (productId: string, title: string, extra: object = {}) => ({
    productId,
    title,
    kind: "Game",
    availableOn: ["XboxOne", "XboxSeriesX"],
    image: `https://store-images.s-microsoft.com/image/${productId}`,
    ...extra,
  });
  await page.route("**/relay/emerald.xboxservices.com/xboxcomfd/search/games?**", (route) =>
    route.fulfill({
      json: {
        products: [
          product("9AAAAAAAAAA1", "Moss Garden"),
          product("9AAAAAAAAAA6", "Moss Garden: Night Bloom", { kind: "Durable" }), // add-on
          product("9AAAAAAAAAA7", "Moss Garden Demo"),
          product("9AAAAAAAAAA8", "Moss Garden PC", { availableOn: ["PC"] }), // its publisher's
          product("9AAAAAAAAAA2", "Pocket Kettle", { availableOn: ["Xbox360", "XboxOne"] }),
          product("9AAAAAAAAAA3", "Halo Infinite"), // yours: listed with your games instead
          product("9AAAAAAAAAA9", "Lantern Fox"), // an Xbox 360 game, on newer consoles
        ],
      },
    }),
  );
  await page.route("https://displaycatalog.mp.microsoft.com/**", (route) => {
    const id = new URL(route.request().url()).searchParams.get("bigIds");
    if (id === "9AAAAAAAAAA9")
      return route.fulfill({
        json: {
          Products: [
            {
              ProductType: "Game",
              AlternateIds: [{ IdType: "XboxTitleId", Value: "779" }], // its package's
              Properties: {
                Attributes: [{ Name: "XboxLive" }],
                PackageIdentityName: "Xbox360BackwardCompatibil.PrimaryLanternFox",
                ProductGroupName: "[Fission] Lantern Fox (4C460001)", // 1279655937 on the 360
              },
            },
          ],
        },
      });
    return route.fulfill({
      json: {
        Products: [
          {
            ProductType: "Game",
            AlternateIds: [{ IdType: "XboxTitleId", Value: id === "9AAAAAAAAAA1" ? "777" : "778" }],
            Properties: { Attributes: id === "9AAAAAAAAAA1" ? [{ Name: "XblAchievements" }] : [] },
          },
        ],
      },
    });
  });
  // Lantern Fox's list, asked for the Xbox 360 way, under its 360 title ID.
  await page.route("**/relay/achievements.xboxlive.com/**titleId=1279655937**", (route) =>
    route.fulfill({
      json: {
        achievements: new URL(route.request().url()).pathname.endsWith("/titleachievements")
          ? LEGACY_ACHIEVEMENTS.map(({ timeUnlocked: _, ...a }) => ({ ...a, titleId: 1279655937 }))
          : [],
      },
    }),
  );
  // Moss Garden isn't played yet: nothing in it is unlocked.
  await page.route("**/relay/achievements.xboxlive.com/**titleId=777**", (route) =>
    route.fulfill({
      json: {
        achievements: MODERN_ACHIEVEMENTS.map((a) => ({
          ...a,
          progressState: "NotStarted",
          progression: { timeUnlocked: null },
        })),
      },
    }),
  );
}

test("adding an Xbox 360 game you haven't played, which newer consoles can play", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await signIn(page);
  await fakeStore(page);
  await openHunt(page);
  await page.getByRole("button", { name: "Add to hunt" }).click();
  const picker = page.getByRole("dialog", { name: "Add to your hunt" });
  await picker.getByRole("searchbox", { name: "Search for a game" }).fill("lantern");
  await picker.getByRole("button", { name: "Add Lantern Fox to your hunt" }).click();
  await expect(picker.locator(".picker-row", { hasText: "Lantern Fox" })).toContainText("Added");
  await picker.getByRole("button", { name: "Close" }).click();
  // Xbox lists what's in it under its 360 title ID, not its newer package's.
  const now = page.locator('[aria-current="step"]');
  await expect(now.getByRole("heading", { name: "Lantern Fox" })).toBeVisible();
  await expect(now).toContainText("0 / 2 achievements");
  await expect(now).toContainText("0 / 40");
  expect(errors).toEqual([]);
});

test("choosing single achievements from a game in the picker", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await openHunt(page);
  await page.getByRole("button", { name: "Add to hunt" }).click();
  const picker = page.getByRole("dialog", { name: "Add to your hunt" });
  await picker.getByRole("button", { name: "Choose achievements in Halo Infinite" }).click();
  // Focus moves to the game, so keyboard and screen reader users know where they are.
  await expect(picker.getByRole("heading", { name: "Halo Infinite" })).toBeFocused();
  // Only the locked ones; a secret stays hidden.
  await expect(picker.locator(".picker-achievement strong")).toHaveText([
    "Collector",
    "Secret achievement",
  ]);
  // A hidden secret's name stays hidden when it's added, too.
  await picker.getByRole("button", { name: "Add Secret achievement to your hunt" }).click();
  await expect(page.getByRole("status").filter({ hasText: "to your hunt" })).toHaveText(
    "Added a secret achievement to your hunt.",
  );
  await picker
    .getByRole("searchbox", { name: "Search achievements in Halo Infinite" })
    .fill("coll");
  await picker.getByRole("button", { name: "Add Collector to your hunt" }).click();
  await expect(picker.locator(".picker-achievement")).toContainText("Added");
  await picker.getByRole("button", { name: "Add the whole game" }).click();
  await expect(picker.getByRole("button", { name: "Add the whole game" })).toHaveCount(0);
  await picker.getByRole("button", { name: "All games" }).click();
  await expect(picker.getByRole("searchbox", { name: "Search for a game" })).toBeFocused();
  await picker.getByRole("button", { name: "Close" }).click();

  await expect(
    page.locator('[aria-current="step"]').getByRole("heading", { name: "Secret achievement" }),
  ).toBeVisible();
  await expect(page.locator(".journey").locator(".stop.is-ahead .hunt-row-name")).toHaveText([
    "Collector",
    "Halo Infinite",
  ]);
  expect(errors).toEqual([]);
});

test("adding a game you haven't played, found on the Xbox store", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await fakeStore(page);
  await openHunt(page);
  await page.getByRole("button", { name: "Add to hunt" }).click();
  const picker = page.getByRole("dialog", { name: "Add to your hunt" });
  await expect(picker).toContainText("Type a name to find games you haven't played yet");
  await picker.getByRole("searchbox", { name: "Search for a game" }).fill("garden");
  // The made-up store answers every search the same way.
  await expect(picker.locator(".picker-row strong")).toHaveText([
    "Moss Garden",
    "Pocket Kettle",
    "Lantern Fox",
  ]);

  // One with no achievements can't be hunted.
  await picker.getByRole("button", { name: "Add Pocket Kettle to your hunt" }).click();
  await expect(picker).toContainText("This one has no Xbox achievements to hunt.");
  await picker.getByRole("button", { name: "Add Moss Garden to your hunt" }).click();
  await expect(picker.locator(".picker-row", { hasText: "Moss Garden" })).toContainText("Added");
  await expect(page.getByRole("status").filter({ hasText: "to your hunt" })).toHaveText(
    "Added “Moss Garden” to your hunt.",
  );
  await picker.getByRole("button", { name: "Close" }).click();

  const now = page.locator('[aria-current="step"]');
  await expect(now.getByRole("heading", { name: "Moss Garden" })).toBeVisible();
  // Xbox lists what's in it, so there's a target before you start.
  await expect(now).toContainText("0 / 4 achievements");
  // Its name links to it on the Xbox website.
  await expect(now.getByRole("link", { name: "Moss Garden" })).toHaveAttribute(
    "href",
    "https://www.xbox.com/en-GB/games/store/_/9AAAAAAAAAA1",
  );
  // Kept, Store details and all.
  await page.reload();
  await expect(now.getByRole("heading", { name: "Moss Garden" })).toBeVisible();

  // Up next, it still shows what's in it.
  await page.getByRole("button", { name: "Add to hunt" }).click();
  await picker.getByRole("searchbox", { name: "Search for a game" }).fill("halo");
  await picker.getByRole("button", { name: "Add Halo Infinite to your hunt" }).click();
  await picker.getByRole("button", { name: "Close" }).click();
  const upNext = page.locator(".journey");
  await upNext.getByLabel("More options for Halo Infinite").click();
  await upNext.getByRole("button", { name: "Hunt this now" }).click();
  const moss = upNext.getByRole("listitem").filter({ hasText: "Moss Garden" });
  await expect(moss).toContainText("0 / 4 achievements");
  await expect(moss.locator(".gs")).toContainText("0 / 200");
  expect(errors).toEqual([]);
});

test("a long way behind you: only the last few finished goals show, until you ask", async ({
  page,
}) => {
  await signIn(page);
  // Two more finished goals than the usual example: Legendary and Rookie are unlocked too.
  const backup = JSON.parse(HUNT_BACKUP.buffer.toString());
  backup.hunt.push(
    {
      kind: "achievement",
      titleId: "1",
      titleName: "Halo Infinite",
      achievement: { id: "2", name: "Legendary", gamerscore: 50 },
      addedAt: "2026-10-02T09:00:00Z",
    },
    {
      kind: "achievement",
      titleId: "1161889913",
      titleName: "NASCAR 09",
      achievement: { id: "1", name: "Rookie", gamerscore: 10 },
      addedAt: "2026-10-03T09:00:00Z",
    },
  );
  await page.getByRole("link", { name: "Settings" }).click();
  await page
    .locator('input[type="file"]')
    .setInputFiles({ ...HUNT_BACKUP, buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.locator(".backup-outcome")).toContainText("Added 6 goals to your hunt.");
  await openHunt(page);

  const behind = page.locator(".journey .stop.is-behind .hunt-row-name");
  await expect(behind).toHaveText(["First Steps", "Legendary", "Rookie"]);
  const earlier = page.getByRole("button", { name: "Show 1 earlier finished goal" });
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
  await earlier.click();
  await expect(behind).toHaveText(["Gears of War", "First Steps", "Legendary", "Rookie"]);
  await page.getByRole("button", { name: "Hide earlier finished goals" }).click();
  await expect(behind).toHaveCount(3);
});

/** What the app last noted about a goal, from its database (idb-keyval's store). */
const seen = (page: Page, key: string) =>
  page.evaluate(
    (key) =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open("keyval-store");
        open.onsuccess = () => {
          const get = open.result.transaction("keyval").objectStore("keyval").get("huntSeen:2535");
          get.onsuccess = () => resolve(get.result?.[key]);
        };
      }),
    key,
  );

test("since you were last here: what's moved on shows, and goes in the journal", async ({
  page,
}) => {
  const errors = collectErrors(page);
  // A fixed "now", so the unlocks below stay recent enough to be news.
  await page.clock.setFixedTime(new Date("2026-12-08T12:00:00Z"));
  await signIn(page);
  await restoreHunt(page);
  await openHunt(page);
  const journal = page.getByRole("region", { name: "Journal" });
  // Beside the hunt with room; on a phone, folded away above it until you ask.
  const openJournal = async () => {
    const width = page.viewportSize()?.width ?? 0;
    const unfold = journal.getByRole("button", { name: /^Show \(\d+\) the journal$/ });
    if (width >= 1000) return expect(unfold).toHaveCount(0);
    await expect(journal.getByRole("listitem")).toHaveCount(0);
    await unfold.click();
    await expect(journal.getByRole("button", { name: "Hide the journal" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  };
  await openJournal();
  await expect(journal).toContainText("Each day you unlock achievements in a game you're hunting");
  if ((page.viewportSize()?.width ?? 0) >= 1000) {
    const side = await page.locator(".hunt-side").boundingBox();
    const path = await page.locator(".journey").boundingBox();
    expect(side?.x).toBeGreaterThan((path?.x ?? 0) + (path?.width ?? 0));
  }
  // Where things stand is noted: Halo Infinite has 100 of its 200 gamerscore.
  await expect.poll(() => seen(page, "game/1")).toMatchObject({ earned: 100, total: 200 });
  const news = page.getByRole("region", { name: "Since you were last here" });
  await expect(news).toHaveCount(0); // the first look: nothing to compare with

  // Meanwhile, on Xbox: Collector is unlocked (taking Halo Infinite past 75%), and Champion.
  const history = structuredClone(TITLE_HISTORY);
  for (const t of history.titles as { titleId: string; achievement: Record<string, number> }[]) {
    if (t.titleId === "1")
      t.achievement.currentGamerscore = (t.achievement.currentGamerscore ?? 0) + 50;
    if (t.titleId === "1161889913")
      t.achievement.currentGamerscore = (t.achievement.currentGamerscore ?? 0) + 30;
  }
  await page.route("**/relay/titlehub.xboxlive.com/**/titlehistory/**", (route) =>
    route.fulfill({ json: history }),
  );
  await page.route("**/relay/achievements.xboxlive.com/**", async (route) => {
    const titleId = new URL(route.request().url()).searchParams.get("titleId");
    if (titleId === "1")
      return route.fulfill({
        json: {
          achievements: MODERN_ACHIEVEMENTS.map((a) =>
            a.id === "3"
              ? {
                  ...a,
                  progressState: "Achieved",
                  progression: { timeUnlocked: "2026-12-06T20:00:00Z" },
                }
              : a,
          ),
        },
      });
    if (titleId === "1161889913") {
      const all = LEGACY_ACHIEVEMENTS.map((a) =>
        a.id === 2 ? { ...a, timeUnlocked: "2026-12-05T20:00:00Z" } : a,
      );
      const everything = new URL(route.request().url()).pathname.endsWith("/titleachievements");
      return route.fulfill({
        json: { achievements: everything ? all : all.filter((a) => a.timeUnlocked) },
      });
    }
    return route.fallback();
  });
  await page.getByRole("button", { name: "Refresh" }).click();

  // A line a goal: Collector, and the checkpoint it took Halo Infinite past, together.
  await expect(news.getByRole("listitem")).toHaveText([
    "Unlocked 1 achievement in Halo Infinite, worth 50 gamerscore, passing the 75% checkpoint",
    "Finished Champion",
  ]);
  // Only the secret's left to get in Halo Infinite, so it's the rarest, and stays hidden.
  await expect(page.locator('[aria-current="step"]')).toContainText(
    "The rarest one left, a secret achievement, was unlocked by only 30.0% of gamers.",
  );
  await expect(page.locator(".hunt-news-said")).toHaveText(
    "Since you were last here, you unlocked 1 achievement, finished 1 goal and passed 1 checkpoint.",
  );
  // In the journal, a day at a time, newest first: each dated by the unlock that did it.
  const days = journal.locator(".journal-list > li");
  await expect(days).toHaveText([
    /06 Dec 2026\s*Unlocked 1 achievement in Halo Infinite, worth 50 gamerscore, passing the 75% checkpoint/,
    /05 Dec 2026\s*Finished Champion/,
  ]);
  await expect(journal.getByRole("heading", { level: 3 })).toHaveText([
    "06 Dec 2026",
    "05 Dec 2026",
  ]);
  await news.getByRole("button", { name: "Got it" }).click();
  await expect(news).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Hunt" })).toBeFocused();

  // Next time: nothing new to show, and the journal's kept.
  await page.reload();
  await openJournal();
  await expect(days).toHaveCount(2);
  await expect(news).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Halo Infinite on the hunt, then Speedway (made up) after it.
type Title = { titleId: string; name: string; achievement: Record<string, number> };

const TWO_GAMES = {
  name: "backup.json",
  mimeType: "application/json",
  buffer: Buffer.from(
    JSON.stringify({
      format: "achievement-world-backup",
      version: 1,
      exportedAt: "2026-12-06T09:30:00Z",
      xuid: "2535",
      gamertag: "Tester",
      settings: { alwaysShowSecrets: false, firstXbox: "" },
      hallOfFame: [],
      tags: {},
      hunt: [
        { kind: "game", titleId: "1", name: "Halo Infinite", addedAt: "2026-12-01T09:00:00Z" },
        { kind: "game", titleId: "5", name: "Speedway", addedAt: "2026-12-01T09:00:00Z" },
      ],
    }),
  ),
};

const speedway = (unlocked: boolean) =>
  ["Green Flag", "Pole Position", "Photo Finish", "Champion of the Track"].map((name, i) => ({
    ...MODERN_ACHIEVEMENTS[2],
    id: `s${i}`,
    name,
    description: `${name}: done.`,
    ...(unlocked && i < 2
      ? { progressState: "Achieved", progression: { timeUnlocked: `2026-12-08T1${8 + i}:00:00Z` } }
      : {}),
  }));

async function twoGames(page: Page, later: boolean) {
  const history = structuredClone(TITLE_HISTORY) as { titles: Title[] };
  const halo = history.titles.find((t) => t.titleId === "1") as Title;
  history.titles.push({ ...structuredClone(halo), titleId: "5", name: "Speedway" });
  const sw = history.titles.at(-1) as Title;
  sw.achievement = {
    ...sw.achievement,
    currentGamerscore: 0,
    totalGamerscore: 200,
    progressPercentage: 0,
  };
  if (later) {
    halo.achievement = { ...halo.achievement, currentGamerscore: 1000, progressPercentage: 100 };
    sw.achievement = { ...sw.achievement, currentGamerscore: 100, progressPercentage: 50 };
  }
  await page.route("**/relay/titlehub.xboxlive.com/**/titlehistory/**", (route) =>
    route.fulfill({ json: history }),
  );
  await page.route("**/relay/achievements.xboxlive.com/**", (route) => {
    const titleId = new URL(route.request().url()).searchParams.get("titleId");
    if (titleId === "1")
      return route.fulfill({
        json: {
          achievements: MODERN_ACHIEVEMENTS.map((a, i) =>
            later && !a.progression.timeUnlocked
              ? {
                  ...a,
                  progressState: "Achieved",
                  progression: { timeUnlocked: `2026-12-08T1${4 + i}:00:00Z` },
                }
              : a,
          ),
        },
      });
    if (titleId === "5") return route.fulfill({ json: { achievements: speedway(later) } });
    return route.fallback();
  });
}

test("finishing one game and starting the next the same day: a line for each", async ({ page }) => {
  const errors = collectErrors(page);
  await page.clock.setFixedTime(new Date("2026-12-08T21:00:00Z"));
  await fakeMicrosoftAndXbox(page);
  await twoGames(page, false);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.locator('input[type="file"]').setInputFiles(TWO_GAMES);
  await expect(page.locator(".backup-outcome")).toContainText("Added 2 goals to your hunt.");
  await openHunt(page);
  await expect.poll(() => seen(page, "game/5")).toMatchObject({ earned: 0, total: 200 });

  // Then Halo Infinite's last two achievements, and Speedway's first two, the same evening.
  await twoGames(page, true);
  await page.getByRole("button", { name: "Refresh" }).click();
  const news = page.getByRole("region", { name: "Since you were last here" });
  // Newest first: Halo Infinite was finished that afternoon, Speedway played after.
  const lines = [
    "Unlocked 2 achievements in Speedway, worth 100 gamerscore, passing the 25% and 50% checkpoints",
    "Unlocked 2 achievements in Halo Infinite, worth 100 gamerscore, and finished it",
  ];
  await expect(news.getByRole("listitem")).toHaveText(lines);
  await expect(page.locator(".hunt-news-said")).toHaveText(
    "Since you were last here, you unlocked 4 achievements, finished 1 goal and passed 2 checkpoints.",
  );
  const journal = page.getByRole("region", { name: "Journal" });
  if ((page.viewportSize()?.width ?? 0) < 1000)
    await journal.getByRole("button", { name: "Show (1) the journal" }).click();
  // The date once, then the day's lines.
  await expect(journal.getByRole("heading", { level: 3 })).toHaveText(["08 Dec 2026"]);
  await expect(journal.locator(".journal-lines li")).toHaveText(lines);
  expect(errors).toEqual([]);
});
