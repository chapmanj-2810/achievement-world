import { expect, type Page, test } from "@playwright/test";

// Microsoft and Xbox are faked here, so this runs anywhere without a real account.
const AUTHORIZE = "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize**";
const TOKEN = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function fakeMicrosoftAndXbox(page: Page, { cancel = false } = {}) {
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
  await page.route("https://images-eds-ssl.xboxlive.com/**", (route) =>
    route.fulfill({ body: PIXEL, contentType: "image/png" }),
  );
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test("sign in, stay signed in, sign out", async ({ page }) => {
  const errors = collectErrors(page);
  await fakeMicrosoftAndXbox(page);
  await page.goto("/");

  await page.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await expect(page.getByRole("heading", { name: "Hello, Tester" })).toBeVisible();
  await expect(page.getByText("65,945 G")).toBeVisible();
  await expect(page.locator(".topbar .gamertag")).toHaveText("Tester");
  expect(new URL(page.url()).search).toBe(""); // the sign-in code isn't left in the address bar

  // Everything is saved in this browser, so a reload goes straight back in.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hello, Tester" })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();

  // Including any Content Security Policy violations.
  expect(errors).toEqual([]);
});

test("a cancelled sign-in is explained", async ({ page }) => {
  await fakeMicrosoftAndXbox(page, { cancel: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await expect(page.getByRole("alert")).toHaveText("Sign-in was cancelled.");
});

test("the site sends its security headers", async ({ request }) => {
  const response = await request.get("/");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("the relay turns away other websites and other services", async ({ request }) => {
  const otherSite = await request.get("/relay/profile.xboxlive.com/x", {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  expect(otherSite.status()).toBe(403);
  const otherService = await request.get("/relay/example.com/x");
  expect(otherService.status()).toBe(400);
});
