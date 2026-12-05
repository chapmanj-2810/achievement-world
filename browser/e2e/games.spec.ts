import { expect, type Page, test } from "@playwright/test";
import { collectErrors, fakeMicrosoftAndXbox } from "./fakes";

async function signIn(page: Page) {
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.getByRole("heading", { name: "Your games", exact: true })).toBeVisible();
}

const cardNames = (page: Page) => page.locator(".game-card h3").allTextContents();

test("your games, with search, filters and sorting", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);

  await expect(page.getByText("3 games")).toBeVisible();
  expect(await cardNames(page)).toEqual(["Halo Infinite", "NASCAR 09", "Gears of War"]);
  const halo = page.locator(".game-card", { hasText: "Halo Infinite" });
  await expect(halo).toContainText("25%");
  await expect(halo).toContainText("250 / 1,000");
  await expect(halo).toContainText("Played Dec 2026");
  await expect(page.locator(".game-card", { hasText: "Gears of War" })).toContainText("Completed");
  await expect(page.getByRole("img", { name: "Mythic" })).toHaveCount(1);

  // Every tile's art loads: store art, and old Xbox 360 box art through the relay.
  const images = page.locator(".game-card img.art-image");
  await expect(images).toHaveCount(3);
  await expect(page.locator(".game-card", { hasText: "NASCAR 09" }).locator("img")).toHaveAttribute(
    "src",
    "/relay/download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/boxartlg.jpg",
  );
  for (const image of await images.all()) {
    await expect(image).toHaveJSProperty("complete", true);
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }

  await page.getByRole("searchbox", { name: "Search games" }).fill("halo");
  await expect(page.getByText("Showing 1 of 3 games")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search games" }).fill("");

  await page.locator("summary", { hasText: "All platforms" }).click();
  await page.getByRole("checkbox", { name: "Xbox 360" }).check();
  await expect(page.locator("summary", { hasText: "Xbox 360" })).toBeVisible();
  expect(await cardNames(page)).toEqual(["NASCAR 09", "Gears of War"]);
  await page.keyboard.press("Escape"); // closes the dropdown

  await page.getByRole("combobox", { name: "Sort by" }).selectOption("gamerscore");
  expect(await cardNames(page)).toEqual(["Gears of War", "NASCAR 09"]);

  await page.locator("summary", { hasText: "Any console" }).click();
  await expect(page.getByRole("checkbox", { name: "Needs Xbox 360" })).toBeVisible();
  await page.getByRole("heading", { name: "Your games", exact: true }).click(); // clicking away closes it
  await expect(page.getByRole("checkbox", { name: "Needs Xbox 360" })).toBeHidden();

  // One status at a time.
  await expect(page.getByRole("combobox", { name: "Status" }).locator("option")).toHaveText([
    "Any status",
    "Mythic",
    "Completed",
  ]);
  await page.getByRole("combobox", { name: "Status" }).selectOption("completed");
  expect(await cardNames(page)).toEqual(["Gears of War"]);
  await page.getByRole("combobox", { name: "Status" }).selectOption("any");
  expect(await cardNames(page)).toEqual(["Gears of War", "NASCAR 09"]);

  await page.getByRole("searchbox", { name: "Search games" }).fill("zelda");
  await expect(page.getByText("No games match your filters.")).toBeVisible();

  expect(errors).toEqual([]);
});

test("a game opens its own page, and Back returns to the list as you left it", async ({ page }) => {
  await signIn(page);
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("name");
  await page.getByRole("link", { name: /NASCAR 09/ }).click();

  await expect(page).toHaveURL(/\/games\/1161889913$/);
  await expect(page.getByRole("heading", { name: "NASCAR 09" })).toBeVisible();
  await expect(page).toHaveTitle("NASCAR 09 · Achievement World");

  await page.goBack();
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveValue("name");
  expect(await cardNames(page)).toEqual(["Gears of War", "Halo Infinite", "NASCAR 09"]);

  // A game's address works when opened directly too.
  await page.goto("/games/1161889913");
  await expect(page.getByRole("heading", { name: "NASCAR 09" })).toBeVisible();
});

test("games are kept on the device, and Refresh fetches them again", async ({ page }) => {
  await signIn(page);
  let requests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/relay/titlehub.xboxlive.com/")) requests++;
  });

  await page.reload();
  await expect(page.getByText("3 games")).toBeVisible();
  expect(requests).toBe(0); // opened from the saved copy

  // The button is just an icon, so check the icon really draws.
  const icon = page.getByRole("button", { name: "Refresh" }).locator("use");
  expect(await icon.evaluate((use) => (use as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(
    0,
  );
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  expect(requests).toBe(1);
});

test("a failed refresh keeps your games and says so", async ({ page }) => {
  await signIn(page);
  await page.route("**/relay/titlehub.xboxlive.com/**", (route) => route.fulfill({ status: 503 }));
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Couldn't refresh: Xbox Live request failed (503).",
  );
  await expect(page.getByText("3 games")).toBeVisible();
});

test("tiles line up, however long a game's name", async ({ page }) => {
  const errors = collectErrors(page);
  const tile = (titleId: string, name: string, done: boolean) => ({
    titleId,
    name,
    displayImage: `http://store-images.s-microsoft.com/image/${titleId}`,
    devices: ["Xbox360"],
    achievement: {
      sourceVersion: 1,
      totalGamerscore: 1000,
      currentGamerscore: done ? 1000 : 300,
      progressPercentage: done ? 100 : 30,
    },
    titleHistory: { lastTimePlayed: "2026-11-15T20:00:00Z" },
  });
  const long = "A Very Long Game Name That Goes On And On, Part Two: The Sequel Edition";
  const games = [
    tile("11", "Short", false),
    tile("12", long, true),
    tile("13", "Middling Length Name Here", false),
    tile("14", "Done", true),
    tile("15", "Another Rather Long Game Name", false),
    tile("16", "Six", false),
  ];
  await fakeMicrosoftAndXbox(page);
  await page.route("**/relay/titlehub.xboxlive.com/**/titlehistory/**", (route) =>
    route.fulfill({ json: { titles: games } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).first().click();
  await expect(page.locator(".game-card")).toHaveCount(6);

  // A long name is cut to two lines, with the full name kept for hovering.
  const longTitle = page.locator(".game-card h3", { hasText: "A Very Long" });
  await expect(longTitle).toHaveAttribute("title", long);
  const lines = await longTitle.evaluate(
    (h) => h.clientHeight / parseFloat(getComputedStyle(h).lineHeight),
  );
  expect(Math.round(lines)).toBe(2);

  // The details say when you last played: the month, in full (never cut off).
  const meta = page.locator(".game-card-meta").first();
  await expect(meta).toContainText("Played Nov 2026");
  expect(await meta.evaluate((m) => m.scrollWidth <= m.clientWidth)).toBe(true);

  // A completed game has a full bar, like any other tile.
  await expect(page.locator(".game-card .meter")).toHaveCount(6);
  await expect(
    page.locator(".game-card", { hasText: "Done" }).getByRole("progressbar"),
  ).toHaveAttribute("value", "100");

  // Across each row of tiles, every part starts at the same height, and the figures
  // (which can wrap on a narrow tile) share a bottom line, with the score bottom-left.
  const parts = await page.locator(".game-card").evaluateAll((cards) =>
    cards.map((card) => {
      const box = (part: string) => card.querySelector(part)?.getBoundingClientRect();
      return {
        row: Math.round(card.getBoundingClientRect().top),
        edges: [
          box("h3")?.top,
          box(".game-card-meta")?.top,
          box(".meter")?.top,
          box(".figures")?.bottom,
          // The score sits in the same spot on every tile, completed or not.
          box(".figures .gs")?.bottom,
          (box(".figures .gs")?.left ?? 0) - card.getBoundingClientRect().left,
        ].map((edge) => edge ?? -1),
      };
    }),
  );
  for (const { row, edges } of parts) {
    const first = parts.find((p) => p.row === row);
    edges.forEach((edge, i) => {
      expect(Math.abs(edge - (first?.edges[i] ?? 0))).toBeLessThan(1);
    });
  }
  expect(errors).toEqual([]);
});

test("a game you've tagged shows how many on its card", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await expect(page.locator(".tagged-count")).toHaveCount(0);

  await page.getByRole("link", { name: /Halo Infinite/ }).click();
  for (const name of ["Collector", "First Steps"]) {
    await page.getByLabel(`More options for ${name}`).click();
    await page
      .locator(".achievement", { hasText: name })
      .getByRole("checkbox", { name: "DLC" })
      .check();
    await page.keyboard.press("Escape");
  }
  await page.getByRole("link", { name: "Games", exact: true }).click();

  const halo = page.locator(".game-card", { hasText: "Halo Infinite" });
  // A number to see, and the whole phrase for screen readers and on hover.
  await expect(halo.locator(".tagged-count > span[aria-hidden]")).toHaveText("2");
  await expect(halo.locator(".tagged-count")).toHaveAttribute("title", "2 tagged achievements");
  await expect(halo.locator(".tagged-count .visually-hidden")).toHaveText("2 tagged achievements");
  await expect(page.locator(".tagged-count")).toHaveCount(1);
  expect(errors).toEqual([]);
});
