import type { Page } from "@playwright/test";

// Microsoft and Xbox are faked here, so this runs anywhere without a real account.
const AUTHORIZE = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize**";
const TOKEN = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

export async function fakeMicrosoftAndXbox(page: Page, { cancel = false } = {}) {
  await page.route(AUTHORIZE, async (route) => {
    const url = new URL(route.request().url());
    const back = new URL(url.searchParams.get("redirect_uri") ?? "");
    if (cancel) back.searchParams.set("error", "access_denied");
    else {
      back.searchParams.set("code", "the-code");
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
    }
    await route.fulfill({ status: 302, headers: { Location: back.toString() } });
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
              { id: "Gamerscore", value: "65945" },
              { id: "GameDisplayPicRaw", value: "https://images-eds-ssl.xboxlive.com/image?url=a" },
            ],
          },
        ],
      },
    }),
  );
  await page.route("**/relay/titlehub.xboxlive.com/**", (route) =>
    route.fulfill({ json: TITLE_HISTORY }),
  );
  for (const images of [
    "https://images-eds-ssl.xboxlive.com/**",
    "https://store-images.s-microsoft.com/**",
    "**/relay/download.xbox.com/**",
  ]) {
    await page.route(images, (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  }
}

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
