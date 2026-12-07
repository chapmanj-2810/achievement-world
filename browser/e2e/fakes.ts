import { type BrowserContext, expect, type Page } from "@playwright/test";

// Microsoft and Xbox are faked here, so this runs anywhere without a real account.
const AUTHORIZE = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize**";
const TOKEN = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

/** Fakes for one page, or for a whole browser (which also reaches a service worker's requests). */
export async function fakeMicrosoftAndXbox(
  page: Page | BrowserContext,
  { cancel = false, gamerscore = 65945 } = {},
) {
  await page.route(AUTHORIZE, async (route) => {
    const url = new URL(route.request().url());
    const back = new URL(url.searchParams.get("redirect_uri") ?? "");
    if (cancel) back.searchParams.set("error", "access_denied");
    else {
      back.searchParams.set("code", "the-code");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
    }
    // Not a 302: Playwright can't fake redirects in Safari's engine (WebKit).
    await route.fulfill({
      contentType: "text/html",
      body: `<script>location.replace(${JSON.stringify(back.toString())})</script>`,
    });
  });
  await page.route(TOKEN, (route) =>
    route.fulfill({
      json: { access_token: "ms-token", refresh_token: "refresh", expires_in: 3600 },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.route("https://user.auth.xboxlive.com/user/authenticate", (route) =>
    route.fulfill({
      json: { Token: "user-token" },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.route("https://xsts.auth.xboxlive.com/xsts/authorize", (route) =>
    route.fulfill({
      json: {
        Token: "xsts-token",
        NotAfter: new Date(Date.now() + 3_600_000).toISOString(),
        DisplayClaims: { xui: [{ uhs: "hash", xid: "2535", gtg: "Tester" }] },
      },
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await page.route("**/relay/profile.xboxlive.com/**", (route) =>
    route.fulfill({
      json: {
        profileUsers: [
          {
            settings: [
              { id: "Gamertag", value: "Tester" },
              { id: "Gamerscore", value: String(gamerscore) },
              { id: "GameDisplayPicRaw", value: "https://images-eds-ssl.xboxlive.com/image?url=a" },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/relay/titlehub.xboxlive.com/**", (route) =>
    route.fulfill({
      json: route.request().url().includes("/titlehistory/")
        ? TITLE_HISTORY
        : route.request().url().includes("titleid(1)")
          ? STORE_DETAILS
          : { titles: [] }, // the others aren't sold any more
    }),
  );
  await page.route("**/relay/achievements.xboxlive.com/**", (route) => {
    const url = new URL(route.request().url());
    const titleId = url.searchParams.get("titleId");
    if (titleId !== "1161889913" && titleId !== "3") {
      const unlockedOnly = url.searchParams.get("unlockedOnly") === "true";
      return route.fulfill({
        json: {
          achievements: MODERN_ACHIEVEMENTS.filter(
            (a) => !unlockedOnly || a.progressState === "Achieved",
          ),
        },
      });
    }
    return route.fulfill({
      json: {
        achievements: url.pathname.endsWith("/titleachievements")
          ? LEGACY_ACHIEVEMENTS
          : LEGACY_ACHIEVEMENTS.filter((a) => a.timeUnlocked),
      },
    });
  });
  // Searching for games to hunt finds nothing, unless a test says otherwise.
  await page.route("**/relay/emerald.xboxservices.com/**", (route) =>
    route.fulfill({ json: { products: [] } }),
  );
  // Searching by name for art: only Steam knows Gears of War, which has no Xbox pictures.
  await page.route("**/relay/storeedgefd.dsx.mp.microsoft.com/**", (route) =>
    route.fulfill({ json: { Payload: { SearchResults: [] } } }),
  );
  await page.route("**/relay/store.steampowered.com/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/storesearch")) {
      const found = url.searchParams.get("term") === "gears of war";
      return route.fulfill({ json: { items: found ? [{ id: 9, name: "Gears of War" }] : [] } });
    }
    return route.fulfill({
      json: {
        9: {
          data: { release_date: { date: "Nov 6, 2007" }, screenshots: [{ path_full: STEAM_SHOT }] },
        },
      },
    });
  });
  await page.route("https://en.wikipedia.org/**", (route) =>
    route.fulfill({ json: { query: { pages: { "-1": { title: "x", missing: "" } } } } }),
  );
  for (const images of [
    "https://images-eds-ssl.xboxlive.com/**",
    "https://image-ssl.xboxlive.com/**",
    "https://store-images.s-microsoft.com/**",
    "**/relay/download.xbox.com/**",
    "https://shared.akamai.steamstatic.com/**",
  ]) {
    await page.route(images, (route) =>
      route.fulfill({
        // A Marketplace background has to be a real size to be worth showing; Gears of
        // War's is nearly empty.
        body:
          route.request().url().endsWith("/background.jpg") &&
          !route.request().url().includes("-d80200000003/")
            ? BACKGROUND
            : PIXEL,
        contentType: "image/png",
      }),
    );
  }
}

export const STEAM_SHOT =
  "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/9/ss_1.jpg";
const BACKGROUND = Buffer.concat([PIXEL, Buffer.alloc(40_000)]);

const STORE_DETAILS = {
  titles: [
    {
      name: "Halo Infinite",
      detail: { shortDescription: "Master Chief returns in the most expansive Halo yet." },
      images: [{ type: "Screenshot", url: "http://store-images.s-microsoft.com/image/shot" }],
    },
  ],
};

const modern = (
  id: string,
  name: string,
  unlocked: string | null,
  percent: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name,
  description: `${name}: done.`,
  lockedDescription: `${name}: how to.`,
  progressState: unlocked ? "Achieved" : "NotStarted",
  progression: { timeUnlocked: unlocked },
  rewards: [{ type: "Gamerscore", value: "50" }],
  mediaAssets: [{ type: "Icon", url: `https://images-eds-ssl.xboxlive.com/image?url=${id}` }],
  rarity: { currentPercentage: percent },
  ...extra,
});

export const MODERN_ACHIEVEMENTS = [
  modern("1", "First Steps", "2026-11-01T20:00:00Z", 80),
  modern("2", "Legendary", "2026-11-30T20:00:00Z", 0.5),
  modern("3", "Collector", null, 5),
  modern("4", "The Twist", null, 30, {
    isSecret: true,
    lockedDescription: "This is a secret achievement.",
    description: "Learn who you really are.",
  }),
];

export const LEGACY_ACHIEVEMENTS = [
  {
    id: 1,
    titleId: 1161889913,
    name: "Rookie",
    gamerscore: 10,
    imageId: 1,
    timeUnlocked: "1753-01-01T00:00:00Z",
  },
  { id: 2, titleId: 1161889913, name: "Champion", gamerscore: 30, imageId: 2 },
];

export const TITLE_HISTORY = {
  titles: [
    game("1", "Halo Infinite", {
      totalGamerscore: 1000,
      currentGamerscore: 250,
      progressPercentage: 25,
    }),
    game(
      "1161889913",
      "NASCAR 09",
      { sourceVersion: 1, totalGamerscore: 1000, currentGamerscore: 40, progressPercentage: 4 },
      { displayImage: null, devices: ["Xbox360"] },
    ),
    game("3", "Gears of War", {
      sourceVersion: 1,
      totalGamerscore: 1000,
      currentGamerscore: 1000,
      progressPercentage: 100,
      isMythic: true,
    }),
  ],
};

function game(
  titleId: string,
  name: string,
  achievement: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    titleId,
    name,
    displayImage: `http://store-images.s-microsoft.com/image/${titleId}`,
    devices: ["XboxSeries"],
    achievement,
    titleHistory: { lastTimePlayed: "2026-12-01T20:00:00Z" },
    ...extra,
  };
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

/** A backup holding a hunt: one finished game, one unlocked achievement, and two still to go. */
export const HUNT_BACKUP = {
  name: "achievement-world-backup-Tester-2026-12-06.json",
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
        {
          kind: "achievement",
          titleId: "1161889913",
          titleName: "NASCAR 09",
          achievement: { id: "2", name: "Champion", gamerscore: 30 },
          addedAt: "2026-12-01T09:00:00Z",
        },
        { kind: "game", titleId: "3", name: "Gears of War", addedAt: "2026-11-01T09:00:00Z" },
        {
          kind: "achievement",
          titleId: "1",
          titleName: "Halo Infinite",
          achievement: { id: "1", name: "First Steps", gamerscore: 50 },
          addedAt: "2026-10-01T09:00:00Z",
        },
      ],
    }),
  ),
};

export async function restoreHunt(page: Page) {
  await page.getByRole("link", { name: "Settings" }).click();
  await page.locator('input[type="file"]').setInputFiles(HUNT_BACKUP);
  await expect(page.locator(".backup-outcome")).toContainText("Added 4 goals to your hunt.");
}

/**
 * Keeps the app's database busy, as on a phone saving lots of games, so a new order can't
 * be saved yet: it holds a change open (idb-keyval's store) until the page goes.
 */
export const holdDatabase = (page: Page) =>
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
