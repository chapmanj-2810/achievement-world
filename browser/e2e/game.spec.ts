import { expect, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox, STEAM_SHOT } from "./fakes";

async function openGame(page: Page, name: string) {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.locator(".achievement-list")).toBeVisible();
}

const rowNames = (page: Page) => page.locator(".achievement h3").allTextContents();

test("a modern game: banner, progress, rarity and secrets", async ({ page }) => {
  const errors = collectErrors(page);
  await openGame(page, "Halo Infinite");

  await expect(
    page.getByText("Master Chief returns in the most expansive Halo yet."),
  ).toBeVisible();
  await expect(page.locator(".hero-backdrop")).toHaveAttribute(
    "src",
    "https://store-images.s-microsoft.com/image/shot?w=1600",
  );
  await expect(page.locator(".game-hero .figures")).toContainText("2 / 4 achievements");
  await expect(page.locator(".game-hero .figures")).toContainText("100 / 200");

  // Recently unlocked first; then locked in game order.
  expect(await rowNames(page)).toEqual([
    "Legendary",
    "First Steps",
    "Collector",
    "Secret achievement",
  ]);
  const legendary = page.locator(".achievement", { hasText: "Legendary" });
  await expect(legendary).toContainText("Ultra rare");
  await expect(legendary).toContainText("0.50% of gamers unlocked this");
  await expect(legendary).toContainText("30 Nov 2026");
  await expect(page.locator(".achievement", { hasText: "Collector" })).toContainText(
    "Collector: how to.",
  );

  // The secret stays hidden until asked, and can be hidden again.
  await expect(page.getByText("Learn who you really are.")).toBeHidden();
  await page.getByRole("button", { name: "Reveal" }).click();
  await expect(page.getByText("Learn who you really are.")).toBeVisible();
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByText("Learn who you really are.")).toBeHidden();
  await page.getByText("Hidden to avoid spoilers.").click(); // the whole row works
  await expect(page.getByText("Learn who you really are.")).toBeVisible();

  await page.getByRole("button", { name: "Locked", exact: true }).click();
  expect(await rowNames(page)).toEqual(["Collector", "The Twist Secret"]);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("combobox", { name: "Sort achievements" }).selectOption("rarest");
  expect((await rowNames(page))[0]).toBe("Legendary");

  expect(errors).toEqual([]);
});

test("an Xbox 360 game that's no longer sold", async ({ page }) => {
  await openGame(page, "NASCAR 09");
  // No store screenshot, so the Xbox 360 Marketplace background, through the relay.
  await expect(page.locator(".hero-backdrop")).toHaveAttribute(
    "src",
    "/relay/download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/background.jpg",
  );
  // Said once, in the badges beside the platform.
  const hero = page.locator(".game-hero");
  await expect(hero.getByText("Not backward compatible")).toHaveCount(1);
  await expect(hero.locator(".badge-360-only")).toHaveAttribute("title", "Needs an Xbox 360");
  // Unlocked offline: Xbox doesn't know when.
  await expect(page.locator(".achievement", { hasText: "Rookie" })).toContainText("Unlocked");
  await expect(page.locator(".achievement", { hasText: "Champion" })).toContainText("Locked");
  await expect(page.locator(".achievement img").first()).toHaveAttribute(
    "src",
    "https://image-ssl.xboxlive.com/global/t.45410879/ach/0/1",
  );
});

test("a game's achievements are kept on the device", async ({ page }) => {
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/relay/achievements.xboxlive.com/")) requests++;
  });
  await openGame(page, "Halo Infinite");
  expect(requests).toBe(1);
  await page.goBack();
  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  await expect(page.locator(".achievement-list")).toBeVisible();
  await page.reload();
  await expect(page.locator(".achievement-list")).toBeVisible();
  expect(requests).toBe(1);
});

test("a game Xbox can't load says so", async ({ page }) => {
  await fakeMicrosoftAndXbox(page);
  await page.route("**/relay/achievements.xboxlive.com/**", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Couldn't load this game's achievements: Xbox Live request failed (503).",
  );
});

test("a game Xbox has no pictures of gets art found by name", async ({ page }) => {
  const errors = collectErrors(page);
  await openGame(page, "Gears of War");
  // No store listing and a nearly empty Marketplace background, so Steam's screenshot.
  await expect(page.locator(".hero-backdrop")).toHaveAttribute("src", STEAM_SHOT);
  await expect(page.locator(".hero-backdrop")).not.toHaveClass(/hero-backdrop-blur/);
  // A backward compatible Xbox 360 game says so once, in the badge.
  await expect(page.locator(".game-hero").getByText(/backward compatible/i)).toHaveCount(1);
  await expect(page.locator(".game-hero .badge-bc")).toHaveText("Backward compatible");
  expect(errors).toEqual([]);
});

test("on a phone, a long description is cut short and a long list has a way back up", async ({
  page,
  isMobile,
}) => {
  const description = "Master Chief returns in the most expansive Halo yet. ".repeat(12);
  const many = Array.from({ length: 40 }, (_, i) => ({
    id: String(i + 1),
    name: `Achievement ${i + 1}`,
    description: "Do the thing that this achievement asks for.",
    progressState: "NotStarted",
    progression: { timeUnlocked: null },
    rewards: [{ type: "Gamerscore", value: "25" }],
    mediaAssets: [],
  }));
  await fakeMicrosoftAndXbox(page);
  await page.route("**/relay/titlehub.xboxlive.com/**titleid(1)**", (route) =>
    route.fulfill({ json: { titles: [{ name: "Halo Infinite", detail: { description } }] } }),
  );
  await page.route("**/relay/achievements.xboxlive.com/**", (route) =>
    route.fulfill({ json: { achievements: many } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  await expect(page.locator(".achievement")).toHaveCount(40);
  const text = page.locator(".game-description");
  await expect(text).toBeVisible();
  const backToTop = page.getByRole("button", { name: "Back to the top" });

  if (!isMobile) {
    // There's room on a computer: all of it shows, and the browser's own scrolling will do.
    await expect(page.getByRole("button", { name: "Show more" })).toHaveCount(0);
    await page.mouse.wheel(0, 5000);
    await expect(backToTop).toBeHidden();
    return;
  }

  const height = async () => (await text.boundingBox())?.height ?? 0;
  const short = await height();
  await page.getByRole("button", { name: "Show more" }).click();
  expect(await height()).toBeGreaterThan(short * 2);
  await page.getByRole("button", { name: "Show less" }).click();
  expect(await height()).toBe(short);

  await expect(backToTop).toBeHidden();
  await page.locator(".achievement").last().scrollIntoViewIfNeeded();
  await backToTop.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(backToTop).toBeHidden();
});

test("tagging achievements, and filtering by your tags", async ({ page }) => {
  const errors = collectErrors(page);
  await openGame(page, "Halo Infinite");
  const filter = page.locator(".list-controls .dropdown");
  await expect(filter).toHaveCount(0); // nothing tagged yet

  // Locked achievements can be tagged too: they're the ones you still need to plan for.
  const collector = page.locator(".achievement", { hasText: "Collector" });
  await page.getByLabel("More options for Collector").click();
  await collector.getByRole("checkbox", { name: "Multiplayer" }).check();
  await collector.getByRole("checkbox", { name: "Missable" }).check(); // the menu stays open
  await expect(collector.getByRole("checkbox", { name: "DLC" })).not.toBeChecked();
  await expect(collector.locator(".tags")).toHaveText("Your tags: MultiplayerMissable");
  // Only unlocked achievements can go in the hall of fame.
  await expect(collector.getByRole("button", { name: /hall of fame/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // A hidden secret can be tagged without revealing it.
  await page.getByLabel("More options for this secret achievement").click();
  await page.locator(".is-hidden-secret").getByRole("checkbox", { name: "Offline Co-op" }).check();
  await expect(page.getByText("Learn who you really are.")).toBeHidden();
  await page.keyboard.press("Escape");

  // And one as DLC.
  const legendary = page.locator(".achievement", { hasText: "Legendary" });
  await page.getByLabel("More options for Legendary").click();
  await legendary.getByRole("checkbox", { name: "DLC" }).check();
  await page.keyboard.press("Escape");

  // Everything shows to start with, in two groups: how you play, and what you need.
  await expect(filter.locator("summary")).toHaveText("Filter by your tags: All tags");
  await filter.locator("summary").click();
  // Missable is for planning, so it's not there; Single player and Base game are: those
  // tagged neither Multiplayer nor Offline Co-op, and those not tagged DLC.
  const play = filter.getByRole("group", { name: "How you play" });
  const content = filter.getByRole("group", { name: "Content" });
  await expect(play.getByRole("checkbox")).toHaveCount(3);
  await expect(content.getByRole("checkbox")).toHaveCount(2);

  // Just the DLC: the last tick in a group stays, so the list can't empty for no reason.
  await content.getByRole("checkbox", { name: "Base game" }).uncheck();
  expect(await rowNames(page)).toEqual(["Legendary"]);
  await expect(filter.locator("summary")).toContainText("Only DLC");
  await expect(content.getByRole("checkbox", { name: "DLC" })).toBeDisabled();
  await content.getByRole("checkbox", { name: "Base game" }).check();
  await expect(content.getByRole("checkbox", { name: "DLC" })).toBeEnabled();

  // Within a group, ticks add up; across groups, both apply.
  const onlyMultiplayer = ["Single player", "Offline Co-op"];
  for (const name of onlyMultiplayer) await play.getByRole("checkbox", { name }).uncheck();
  expect(await rowNames(page)).toEqual(["Collector"]);
  await expect(filter.locator("summary")).toContainText("Only Multiplayer");
  await content.getByRole("checkbox", { name: "Base game" }).uncheck();
  await expect(page.getByText("No achievements match.")).toBeVisible();
  await expect(filter.locator("summary")).toContainText("Multiplayer · DLC");
  await content.getByRole("checkbox", { name: "Base game" }).check();
  for (const name of onlyMultiplayer) await play.getByRole("checkbox", { name }).check();
  await expect(filter.locator("summary")).toContainText("All tags");

  await play.getByRole("checkbox", { name: "Multiplayer" }).uncheck();
  expect(await rowNames(page)).toEqual(["Legendary", "First Steps", "Secret achievement"]);
  await expect(filter.locator("summary")).toContainText("No Multiplayer");
  await expect(page.locator(".list-summary")).toContainText("3 achievements, hiding Multiplayer");
  await play.getByRole("checkbox", { name: "Offline Co-op" }).uncheck();
  expect(await rowNames(page)).toEqual(["Legendary", "First Steps"]);
  await expect(filter.locator("summary")).toContainText("Only Single player");
  await expect(play.getByRole("checkbox", { name: "Single player" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Locked", exact: true }).click();
  await expect(page.getByText("No achievements match.")).toBeVisible();

  // Kept on this device.
  await page.reload();
  await expect(page.locator(".achievement", { hasText: "Collector" }).locator(".tags")).toHaveText(
    "Your tags: MultiplayerMissable",
  );
  await page.getByLabel("More options for Collector").click();
  await page.getByRole("checkbox", { name: "Multiplayer" }).uncheck();
  await page.getByRole("checkbox", { name: "Missable" }).uncheck();
  await expect(page.locator(".achievement", { hasText: "Collector" }).locator(".tags")).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});

test("tagging many achievements at once", async ({ page }) => {
  const errors = collectErrors(page);
  await openGame(page, "Halo Infinite");

  // All the locked ones are multiplayer: four taps.
  await expect(page.locator(".list-summary")).toContainText("4 achievements");
  await page.getByRole("button", { name: "Locked", exact: true }).click();
  await expect(page.locator(".list-summary")).toContainText("2 locked achievements");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.locator(".selection-bar");
  await expect(bar).toContainText("0 selected");
  await expect(bar.getByRole("button", { name: "Multiplayer" })).toBeDisabled();
  await bar.getByRole("button", { name: "Select all 2" }).click();
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Multiplayer" }).click();
  await expect(bar.getByRole("button", { name: "Multiplayer" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".achievement .tags")).toHaveText([
    "Your tags: Multiplayer",
    "Your tags: Multiplayer",
  ]);
  // The secret stayed hidden.
  await expect(page.getByText("Learn who you really are.")).toBeHidden();

  // Picking one by one; a tag they all have comes off them all.
  await bar.getByRole("button", { name: "Clear" }).click();
  await page.getByRole("checkbox", { name: "Select Collector" }).check();
  await expect(bar).toContainText("1 selected");
  await bar.getByRole("button", { name: "Multiplayer" }).click();
  await expect(page.locator(".achievement", { hasText: "Collector" }).locator(".tags")).toHaveCount(
    0,
  );

  // Changing the filter leaves hidden ones out of the count.
  await page.getByRole("button", { name: "Unlocked", exact: true }).click();
  await expect(bar).toContainText("0 selected");

  await bar.getByRole("button", { name: "Done" }).click();
  await expect(bar).toHaveCount(0);
  // Cancel, beside the count, leaves too.
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect(bar).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Locked", exact: true }).click();
  await expect(page.locator(".achievement .tags")).toHaveText(["Your tags: Multiplayer"]);
  expect(errors).toEqual([]);
});
