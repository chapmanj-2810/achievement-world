import { expect, type Locator, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox, MODERN_ACHIEVEMENTS } from "./fakes";

async function openProfile(page: Page, fakes: Parameters<typeof fakeMicrosoftAndXbox>[1] = {}) {
  await fakeMicrosoftAndXbox(page, fakes);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await expect(page).toHaveURL(/\/profile$/);
}

/**
 * Keeps the app's database busy, as on a phone saving lots of games, so a new order can't
 * be saved yet: it holds a change open (idb-keyval's store) until the page goes.
 */
const holdDatabase = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("keyval-store");
        open.onsuccess = () => {
          const store = open.result.transaction("keyval", "readwrite").objectStore("keyval");
          const keepGoing = () => {
            store.get("hold").onsuccess = keepGoing;
          };
          keepGoing();
          resolve();
        };
      }),
  );

/**
 * With the save held up, reloads (as when you pull down to refresh on a phone), and `names`
 * still show `order`.
 */
async function keptAfterReload(page: Page, names: Locator, order: string[]) {
  await expect(hallOfFame(page)).toHaveAttribute("aria-busy", "true"); // still saving
  await page.reload();
  await expect(names).toHaveText(order);
}

const tile = (page: Page, label: string) => page.locator(".tile", { hasText: label });
const hallOfFame = (page: Page) => page.locator(".hall-of-fame");

for (const gamerscore of [99999, 123456, 1234567]) {
  test(`a gamerscore of ${gamerscore} fits its tile, as do the other stats, at any width`, async ({
    page,
  }) => {
    await openProfile(page, { gamerscore });
    await expect(tile(page, "Gamerscore")).toContainText(gamerscore.toLocaleString("en-GB"));
    for (const width of [360, 600, 601, 800, 1050, 1099, 1100, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const overflowing = await page.locator(".tile").evaluateAll((tiles) =>
        tiles
          .filter((t) => {
            const value = t.querySelector<HTMLElement>(".tile-value");
            return !value || value.scrollWidth > value.clientWidth;
          })
          .map((t) => t.querySelector(".tile-label")?.textContent),
      );
      expect(overflowing, `at ${width}px wide`).toEqual([]);
    }
  });
}

test("your stats and rarest achievements", async ({ page }) => {
  const errors = collectErrors(page);
  await openProfile(page);
  await expect(page).toHaveTitle("Tester · Achievement World");
  await expect(tile(page, "Gamerscore")).toContainText("65,945");
  await expect(tile(page, "Games played")).toContainText("3");
  await expect(tile(page, "Mythic games")).toContainText("1");
  await expect(tile(page, "Games completed")).toContainText("1");

  // Latest first, with when; NASCAR 09's unlock has no date (unlocked offline), so isn't here.
  const recent = page.locator(".recent .ach-card");
  await expect(recent.locator("h3")).toHaveText(["Legendary", "First Steps"]);
  await expect(recent.first()).toContainText("Unlocked 30 Nov 2026");
  await expect(recent.first().locator(".ach-card-side")).toHaveText("Gamerscore50");
  await expect(recent.first()).not.toContainText("of gamers");
  // It comes straight after the stats.
  await expect(page.locator("main h2").first()).toHaveText("Recent unlocks");

  // Rarest first, from every game's unlocks.
  const cards = page.locator(".showcase .ach-card h3");
  await expect(cards).toHaveText(["Legendary", "First Steps"]);
  await expect(page.locator(".showcase .ach-card").first()).toContainText("0.50%");
  await expect(page.locator(".showcase .ach-card").first()).toContainText("Halo Infinite");

  // The hall of fame's laurel draws both branches (the second is the first, mirrored).
  const laurel = hallOfFame(page).locator(".heading-icon");
  const drawn = await laurel.evaluate((svg) => {
    const box = (svg.querySelector("use") as SVGGraphicsElement).getBBox();
    return box.width / svg.getBoundingClientRect().width;
  });
  expect(drawn).toBeGreaterThan(0.8);
  expect(errors).toEqual([]);
});

test("adding to the hall of fame, and removing from a game's page", async ({ page }) => {
  const errors = collectErrors(page);
  await openProfile(page);
  const addButtons = hallOfFame(page).getByRole("button", { name: "Add an achievement" });
  await expect(addButtons).toHaveCount(4);

  // Pick a game, then one of its unlocked achievements, rarest first.
  await addButtons.first().click();
  const picker = page.getByRole("dialog", { name: "Add to hall of fame" });
  await expect(picker).toBeVisible();
  await picker.getByRole("searchbox", { name: "Search your games" }).fill("halo");
  await expect(picker.locator(".picker-row strong")).toHaveText(["Halo Infinite"]);
  await picker.getByRole("button", { name: /Halo Infinite/ }).click();
  await expect(picker.locator(".picker-achievement strong")).toHaveText([
    "Legendary",
    "First Steps",
  ]);
  await picker
    .locator(".picker-achievement", { hasText: "Legendary" })
    .getByRole("button", { name: "Add to hall of fame" })
    .click();
  await expect(page.getByRole("status")).toHaveText("Added “Legendary” to your hall of fame.");
  await expect(picker.locator(".picker-achievement", { hasText: "Legendary" })).toContainText(
    "Added",
  );
  await picker.getByRole("button", { name: "Close" }).click();
  await expect(picker).toBeHidden();
  await expect(hallOfFame(page).locator(".ach-card-hof h3")).toHaveText(["Legendary"]);
  await expect(addButtons).toHaveCount(3);

  // Kept on this device.
  await page.reload();
  await expect(hallOfFame(page).locator(".ach-card-hof h3")).toHaveText(["Legendary"]);

  // A card leads to its achievement on the game's page.
  await hallOfFame(page)
    .getByRole("link", { name: /Legendary/ })
    .click();
  await expect(page).toHaveURL(/\/games\/1#achievement-2$/);
  const row = page.locator("#achievement-2");
  await expect(row).toHaveClass(/is-target/);
  await expect(row.locator(".badge-hall-of-fame")).toBeVisible();
  await row.getByLabel("More options for Legendary").click();
  await row.getByRole("button", { name: "Remove from hall of fame" }).click();
  await expect(page.getByRole("status")).toHaveText("Removed from your hall of fame.");
  await expect(row.locator(".badge-hall-of-fame")).toBeHidden();

  // Add another from the game page instead.
  const first = page.locator(".achievement", { hasText: "First Steps" });
  await first.getByLabel("More options for First Steps").click();
  await first.getByRole("button", { name: "Add to hall of fame" }).click();
  await expect(first.locator(".badge-hall-of-fame")).toBeVisible();
  // Locked achievements can't go in (their menu only has your tags).
  const collector = page.locator(".achievement", { hasText: "Collector" });
  await collector.getByLabel("More options for Collector").click();
  await expect(collector.getByRole("checkbox", { name: "Missable" })).toBeVisible();
  await expect(collector.getByRole("button", { name: /hall of fame/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Profile" }).first().click();
  await expect(hallOfFame(page).locator(".ach-card-hof h3")).toHaveText(["First Steps"]);
  await hallOfFame(page).getByLabel("More options for First Steps").click();
  await hallOfFame(page).getByRole("button", { name: "Remove from hall of fame" }).click();
  await expect(hallOfFame(page).locator(".ach-card-hof")).toHaveCount(0);
  await expect(addButtons).toHaveCount(4);
  expect(errors).toEqual([]);
});

test("the top bar shows where you are", async ({ page }) => {
  await openProfile(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Profile" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Games" }).click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Games" })).toHaveAttribute("aria-current", "page");
  // The gamertag leads to the profile too.
  await page.locator(".topbar a.profile").click();
  await expect(page).toHaveURL(/\/profile$/);
});

test("your progress over time", async ({ page }) => {
  const errors = collectErrors(page);
  await openProfile(page);
  const progress = page.locator(".progress");
  await expect(progress.getByRole("heading", { name: "Your progress over time" })).toBeVisible();
  // Halo's two dated unlocks (50 G each), and two undated Xbox 360 ones (10 G each).
  await expect(progress.locator("figcaption")).toContainText("Gamerscore 120 now");
  await expect(progress).toContainText(
    "2 unlocks (20 G) have no date from Xbox, usually because they were earned offline",
  );

  // It opens on the past year; all time starts at the first unlock.
  const ranges = progress.getByRole("group", { name: "Time range" });
  await expect(ranges.getByRole("button", { name: "Year", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await ranges.getByRole("button", { name: "All time", exact: true }).click();

  // Arrow keys read the totals: the undated ones might or might not have happened yet.
  const chart = progress.getByRole("img", { name: /Gamerscore over time/ });
  await chart.focus();
  await page.keyboard.press("Home");
  await expect(progress.locator(".chart-tooltip")).toHaveText(
    "50–70Gamerscore (range), 1 Nov 2026",
  );
  await page.keyboard.press("End");
  await expect(progress.locator(".chart-tooltip strong")).toHaveText("120");
  await chart.blur();
  await expect(progress.locator(".chart-tooltip")).toHaveCount(0);

  // The past month ends at the same total.
  await ranges.getByRole("button", { name: "Month", exact: true }).click();
  await chart.focus();
  await page.keyboard.press("End");
  await expect(progress.locator(".chart-tooltip strong")).toHaveText("120");
  await chart.blur();

  // Other measures, with a note on how games are counted. On a computer they're buttons; on
  // a phone, where the buttons would wrap onto three rows, a dropdown (Gamerscore to start).
  const buttons = progress.getByRole("group", { name: "Show over time" });
  const dropdown = progress.getByRole("combobox", { name: "Show over time" });
  const phone = (page.viewportSize()?.width ?? 0) <= 600;
  await expect(phone ? dropdown : buttons).toBeVisible();
  await expect(phone ? buttons : dropdown).toBeHidden();
  const show = async (name: string) => {
    if (phone) await dropdown.selectOption({ label: name });
    else await buttons.getByRole("button", { name }).click();
  };
  if (phone) await expect(dropdown).toHaveValue("gamerscore");
  await show("Games played");
  if (phone) await expect(dropdown).toHaveValue("games");
  else
    await expect(buttons.getByRole("button", { name: "Games played" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  await expect(progress.locator("figcaption")).toContainText("Games played 3 now");
  await expect(progress).toContainText("A game counts from its first unlock");
  await show("Mythic games");
  await expect(progress.locator("figcaption")).toContainText("Mythic games 1 now");
  await show("Gamerscore");
  await expect(progress).not.toContainText("A game counts from its first unlock");

  // Hovering shows the same.
  const box = await chart.boundingBox();
  if (!box) throw new Error("no chart");
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
  await expect(progress.locator(".chart-tooltip strong")).toHaveText("120");
  expect(errors).toEqual([]);
});

test("a card shows its achievement straight away, while the rest of the game loads", async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openProfile(page);
  await expect(page.locator(".showcase .ach-card h3")).toHaveText(["Legendary", "First Steps"]);

  // Hold back the game's full list, as a slow Xbox would.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/relay/achievements.xboxlive.com/**", async (route) => {
    if (new URL(route.request().url()).searchParams.has("unlockedOnly")) return route.fallback();
    await held;
    await route.fallback();
  });

  await page
    .locator(".showcase")
    .getByRole("link", { name: /Legendary/ })
    .click();
  const row = page.locator("#achievement-2");
  await expect(row).toHaveClass(/is-target/);
  await expect(row).toBeInViewport();
  await expect(page.getByText("Loading the rest of the achievements…")).toBeVisible();
  await expect(page.locator(".achievement h3")).toHaveText(["Legendary", "First Steps"]);
  await expect(page.getByRole("combobox", { name: "Sort achievements" })).toBeDisabled();
  const before = await row.boundingBox();

  release();
  await expect(page.locator(".achievement")).toHaveCount(4);
  await expect(page.getByText("Loading the rest of the achievements…")).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Sort achievements" })).toBeEnabled();
  // The rest joined underneath: the achievement didn't move.
  expect(await row.boundingBox()).toEqual(before);
  expect(errors).toEqual([]);
});

test("a card's achievement lands in the middle of the screen, clear of the top bar", async ({
  page,
}) => {
  const errors = collectErrors(page);
  // A long game: plenty of unlocks above Legendary, and below.
  const filler = Array.from({ length: 30 }, (_, i) => ({
    id: `f${i}`,
    name: `Filler ${i}`,
    description: "Done.",
    lockedDescription: "How to.",
    progressState: "Achieved",
    progression: { timeUnlocked: `2026-${i < 15 ? "12-01" : "11-20"}T${10 + (i % 10)}:00:00Z` },
    rewards: [{ type: "Gamerscore", value: "5" }],
    rarity: { currentPercentage: 60 },
    mediaAssets: [{ type: "Icon", url: `https://images-eds-ssl.xboxlive.com/image?url=f${i}` }],
  }));
  await fakeMicrosoftAndXbox(page);
  await page.route("**/relay/achievements.xboxlive.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("titleId") !== "1") return route.fallback();
    const unlockedOnly = url.searchParams.has("unlockedOnly");
    const all = [...filler, ...MODERN_ACHIEVEMENTS];
    return route.fulfill({
      json: { achievements: all.filter((a) => !unlockedOnly || a.progressState === "Achieved") },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Profile" })
    .click();
  await page
    .locator(".showcase")
    .getByRole("link", { name: /Legendary/ })
    .click();

  const row = page.locator("#achievement-2");
  await expect(row).toHaveClass(/is-target/);
  await expect(page.locator(".achievement")).toHaveCount(34);
  await expect(page.locator(".game-description")).toBeVisible();
  const bar = await page.locator(".topbar").boundingBox();
  const box = await row.boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  if (!bar || !box) throw new Error("not shown");
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  // Roughly in the middle of what's visible below the bar.
  const middle = (bar.y + bar.height + height) / 2;
  expect(Math.abs(box.y + box.height / 2 - middle)).toBeLessThan(height / 6);
  expect(errors).toEqual([]);
});

/** Signs in and fills the hall of fame with Legendary, First Steps (Halo) and Rookie (NASCAR). */
async function threeInHallOfFame(page: Page) {
  await openProfile(page);
  await hallOfFame(page).getByRole("button", { name: "Add an achievement" }).first().click();
  const picker = page.getByRole("dialog", { name: "Add to hall of fame" });
  const add = async (game: RegExp, achievement: string) => {
    await picker.getByRole("button", { name: game }).click();
    await picker
      .locator(".picker-achievement", { hasText: achievement })
      .getByRole("button", { name: "Add to hall of fame" })
      .click();
    await expect(picker.locator(".picker-achievement", { hasText: achievement })).toContainText(
      "Added",
    );
    await picker.getByRole("button", { name: "All games" }).click();
  };
  await add(/Halo Infinite/, "Legendary");
  await add(/Halo Infinite/, "First Steps");
  await add(/NASCAR 09/, "Rookie");
  await picker.getByRole("button", { name: "Close" }).click();
  const names = hallOfFame(page).locator(".ach-card-hof h3");
  await expect(names).toHaveText(["Legendary", "First Steps", "Rookie"]);
  return names;
}

const touchscreen = (page: Page) => page.evaluate(() => matchMedia("(pointer: coarse)").matches);

test("with a mouse, rearranging the hall of fame by dragging, the keyboard or the menu", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const names = await threeInHallOfFame(page);
  test.skip(await touchscreen(page), "touchscreens use the menu instead: see the next test");

  // Drag Rookie to the front by its handle. Held at the row's end, the row scrolls along.
  const handle = hallOfFame(page).getByRole("button", { name: "Reorder Rookie" });
  await expect(handle).toHaveCSS("touch-action", "none");
  await handle.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const row = await hallOfFame(page).locator(".carousel").boundingBox();
  if (!from || !row) throw new Error("not shown");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await holdDatabase(page);
  await page.mouse.down();
  await page.mouse.move(row.x + 10, from.y + from.height / 2, { steps: 10 });
  await expect(hallOfFame(page).locator(".ach-card.is-dragging")).toHaveCount(1);
  await expect
    .poll(() =>
      hallOfFame(page)
        .locator(".carousel")
        .evaluate((r) => r.scrollLeft),
    )
    .toBe(0);
  await page.mouse.up();
  await expect(names).toHaveText(["Rookie", "Legendary", "First Steps"]);
  await expect(hallOfFame(page).locator(".ach-card.is-dragging")).toHaveCount(0);
  // Kept on this device.
  await keptAfterReload(page, names, ["Rookie", "Legendary", "First Steps"]);

  // The arrow keys on a handle move it too, and say where it went.
  const rookie = hallOfFame(page).getByRole("button", { name: "Reorder Rookie" });
  await rookie.focus();
  await page.keyboard.press("ArrowRight");
  await expect(names).toHaveText(["Legendary", "Rookie", "First Steps"]);
  await expect(rookie).toBeFocused();
  await expect(page.getByText("Rookie moved to place 2 of 3.")).toBeAttached();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight"); // already last: stays put
  await expect(names).toHaveText(["Legendary", "First Steps", "Rookie"]);

  // And so do Move left and Move right, in a card's menu.
  const legendary = hallOfFame(page).locator(".ach-card-hof", { hasText: "Legendary" });
  await legendary.getByLabel("More options for Legendary").click();
  await expect(legendary.getByRole("button", { name: "Move left" })).toBeDisabled();
  // The whole menu shows: the row (which scrolls sideways) doesn't cut it off.
  const menu = await legendary.locator(".menu-items").boundingBox();
  const shown = await hallOfFame(page).locator(".carousel").boundingBox();
  if (!menu || !shown) throw new Error("not shown");
  expect(menu.y + menu.height).toBeLessThanOrEqual(shown.y + shown.height);
  await holdDatabase(page);
  await legendary.getByRole("button", { name: "Move right" }).click();
  await expect(names).toHaveText(["First Steps", "Legendary", "Rookie"]);
  await expect(legendary.getByRole("button", { name: "Move right" })).toBeHidden();
  await keptAfterReload(page, names, ["First Steps", "Legendary", "Rookie"]);
  expect(errors).toEqual([]);
});

test("on a touchscreen, rearranging the hall of fame from each card's menu", async ({ page }) => {
  const errors = collectErrors(page);
  const names = await threeInHallOfFame(page);
  test.skip(!(await touchscreen(page)), "with a mouse, cards are dragged: see the test before");
  // No drag handle, which would fight with swiping the row, and no arrows taking up room.
  await expect(hallOfFame(page).locator(".drag-handle").first()).toBeHidden();
  await expect(hallOfFame(page).getByRole("button", { name: /^Move Rookie/ })).toHaveCount(0);
  // So hall of fame cards are the same height as the recent and rarest ones.
  const heights = await Promise.all(
    [".recent", ".hall-of-fame", ".showcase"].map(async (section) => {
      const box = await page.locator(`${section} .ach-card`).first().boundingBox();
      return Math.round(box?.height ?? 0);
    }),
  );
  expect(new Set(heights).size).toBe(1);

  const rookie = hallOfFame(page).locator(".ach-card-hof", { hasText: "Rookie" });
  await rookie.getByLabel("More options for Rookie").tap();
  await holdDatabase(page);
  await rookie.getByRole("button", { name: "Move left" }).tap();
  await expect(names).toHaveText(["Legendary", "Rookie", "First Steps"]);
  // The card stays in view, to move it again, all the way to the front.
  await expect(rookie).toBeInViewport({ ratio: 0.9 });
  await rookie.getByLabel("More options for Rookie").tap();
  await rookie.getByRole("button", { name: "Move left" }).tap();
  await expect(names).toHaveText(["Rookie", "Legendary", "First Steps"]);
  await rookie.getByLabel("More options for Rookie").tap();
  await expect(rookie.getByRole("button", { name: "Move left" })).toBeDisabled();
  await keptAfterReload(page, names, ["Rookie", "Legendary", "First Steps"]);
  expect(errors).toEqual([]);
});

test("a single hall of fame entry has nothing to reorder", async ({ page }) => {
  await openProfile(page);
  await hallOfFame(page).getByRole("button", { name: "Add an achievement" }).first().click();
  const picker = page.getByRole("dialog", { name: "Add to hall of fame" });
  await picker.getByRole("button", { name: /Halo Infinite/ }).click();
  await picker
    .locator(".picker-achievement", { hasText: "Legendary" })
    .getByRole("button", { name: "Add to hall of fame" })
    .click();
  await picker.getByRole("button", { name: "Close" }).click();
  await expect(hallOfFame(page).locator(".ach-card-hof")).toHaveCount(1);
  await expect(hallOfFame(page).getByRole("button", { name: /Reorder/ })).toHaveCount(0);
  await hallOfFame(page).getByLabel("More options for Legendary").click();
  await expect(hallOfFame(page).getByRole("button", { name: "Move left" })).toHaveCount(0);
});
