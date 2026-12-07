import { describe, expect, it, vi } from "vitest";
import { relay } from "../functions/relay/[[path]]";

const SITE = "https://achievement-world.pages.dev";

function fakeUpstream(body = '{"ok":true}', init: ResponseInit = {}) {
  return vi.fn<typeof fetch>(async () => new Response(body, init));
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`${SITE}${path}`, init);
}

describe("relay", () => {
  it("passes a request on to Xbox and the answer back", async () => {
    const upstream = fakeUpstream('{"gamertag":"Tester"}', {
      status: 200,
      headers: { "Content-Type": "application/json", "Set-Cookie": "tracking=1", Server: "x" },
    });
    const response = await relay(
      request("/relay/profile.xboxlive.com/users/xuid(1)/profile/settings?settings=Gamertag", {
        headers: {
          Authorization: "XBL3.0 x=hash;token",
          "x-xbl-contract-version": "3",
          "Accept-Language": "en-GB",
          Cookie: "secret=1",
          "Sec-Fetch-Site": "same-origin",
        },
      }),
      upstream,
    );

    expect(await response.json()).toEqual({ gamertag: "Tester" });
    expect(response.status).toBe(200);
    // Only the headers that are needed come back; nothing is cached on the way.
    expect([...response.headers.keys()].sort()).toEqual([
      "cache-control",
      "content-security-policy",
      "content-type",
      "referrer-policy",
      "x-content-type-options",
    ]);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const [url, init] = upstream.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://profile.xboxlive.com/users/xuid(1)/profile/settings?settings=Gamertag",
    );
    const sent = new Headers(init?.headers);
    expect(sent.get("authorization")).toBe("XBL3.0 x=hash;token");
    expect(sent.get("x-xbl-contract-version")).toBe("3");
    expect(sent.get("accept-language")).toBe("en-GB");
    expect(sent.has("cookie")).toBe(false);
    expect(init?.redirect).toBe("manual");
  });

  it("passes on Xbox's errors and when to retry", async () => {
    const upstream = fakeUpstream("slow down", { status: 429, headers: { "Retry-After": "5" } });
    const response = await relay(request("/relay/titlehub.xboxlive.com/x"), upstream);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("5");
  });

  it("passes on a failure's status, but not what came with it", async () => {
    const upstream = fakeUpstream("<html>oops</html>", {
      status: 500,
      headers: { "Content-Type": "text/html" },
    });
    const response = await relay(request("/relay/achievements.xboxlive.com/x"), upstream);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("only passes on JSON from Xbox", async () => {
    const upstream = fakeUpstream("<script>", { headers: { "Content-Type": "text/html" } });
    expect((await relay(request("/relay/titlehub.xboxlive.com/x"), upstream)).status).toBe(502);
  });

  it("makes every answer safe, even a refusal", async () => {
    for (const path of ["/relay/profile.xboxlive.com/x", "/relay/example.com/x"]) {
      const response = await relay(
        request(path),
        fakeUpstream("{}", {
          headers: { "Content-Type": "application/json" },
        }),
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toBe(
        "default-src 'none'; frame-ancestors 'none'; sandbox",
      );
    }
  });

  it.each([
    ["/relay/example.com/x", "not an Xbox service"],
    ["/relay/xboxlive.com.evil.example/x", "only looks like Xbox"],
    ["/relay/evil.example/profile.xboxlive.com/x", "Xbox only in the path"],
    ["/relay/", "no service at all"],
    ["/relay/userpresence.xboxlive.com/x", "an Xbox service the app doesn't use"],
    ["/relay/xsts.auth.xboxlive.com/x", "Xbox sign-in, which the app does directly"],
  ])("refuses %s (%s)", async (path) => {
    const upstream = fakeUpstream();
    const response = await relay(request(path), upstream);
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses other websites", async () => {
    const upstream = fakeUpstream();
    const response = await relay(
      request("/relay/profile.xboxlive.com/x", { headers: { "Sec-Fetch-Site": "cross-site" } }),
      upstream,
    );
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("only lets the app read: no other methods, anywhere", async () => {
    const upstream = fakeUpstream();
    for (const path of [
      "/relay/profile.xboxlive.com/x",
      "/relay/achievements.xboxlive.com/batch",
      "/relay/store.steampowered.com/api/storesearch/",
      "/relay/download.xbox.com/content/images/x/1033/boxartlg.jpg",
    ]) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        const response = await relay(request(path, { method, body: "x" }), upstream);
        expect(response.status).toBe(405);
      }
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  describe("Xbox 360 Marketplace art", () => {
    const BOX_ART = "/content/images/66acd000-77fe-1000-9115-d80245410879/1033/boxartlg.jpg";

    it("fetches it over plain http, without anything from the browser, and lets it be kept", async () => {
      const upstream = fakeUpstream("jpeg", { headers: { "Content-Type": "image/jpeg" } });
      const response = await relay(
        request(`/relay/download.xbox.com${BOX_ART}`, {
          headers: { Authorization: "XBL3.0 x=hash;token", Cookie: "secret=1" },
        }),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("jpeg");
      expect(response.headers.get("content-type")).toBe("image/jpeg");
      expect(response.headers.get("cache-control")).toBe("public, max-age=604800");
      const [url, init] = upstream.mock.calls[0] ?? [];
      expect(url).toBe(`http://download.xbox.com${BOX_ART}`);
      expect(init?.headers).toBeUndefined();
    });

    it("only fetches images", async () => {
      const upstream = fakeUpstream("<html>", { headers: { "Content-Type": "text/html" } });
      expect((await relay(request(`/relay/download.xbox.com${BOX_ART}`), upstream)).status).toBe(
        404,
      );
      for (const path of ["/content/images/x/default.xex", "/other/x.jpg"]) {
        expect((await relay(request(`/relay/download.xbox.com${path}`), upstream)).status).toBe(
          400,
        );
      }
    });

    it("never passes on SVG, which can carry scripts", async () => {
      const upstream = fakeUpstream("<svg>", { headers: { "Content-Type": "image/svg+xml" } });
      expect((await relay(request(`/relay/download.xbox.com${BOX_ART}`), upstream)).status).toBe(
        404,
      );
    });

    it("passes on a missing image as missing", async () => {
      const upstream = fakeUpstream("", { status: 404, headers: { "Content-Type": "text/html" } });
      expect((await relay(request(`/relay/download.xbox.com${BOX_ART}`), upstream)).status).toBe(
        404,
      );
    });
  });

  describe("Xbox 360 achievement icons", () => {
    const ICON = "/global/t.4541080f/ach/0/1a";

    it("fetches them without anything from the browser, and lets them be kept", async () => {
      const upstream = fakeUpstream("png", { headers: { "Content-Type": "image/png" } });
      const response = await relay(
        request(`/relay/image-ssl.xboxlive.com${ICON}`, {
          headers: { Authorization: "XBL3.0 x=hash;token" },
        }),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("cache-control")).toBe("public, max-age=604800");
      const [url, init] = upstream.mock.calls[0] ?? [];
      expect(url).toBe(`https://image-ssl.xboxlive.com${ICON}`);
      expect(init?.headers).toBeUndefined();
    });

    it("only reaches achievement icons", async () => {
      const upstream = fakeUpstream("png", { headers: { "Content-Type": "image/png" } });
      for (const path of ["/global/t.1/other/0/1", "/x", `${ICON}?x=1`]) {
        const response = await relay(request(`/relay/image-ssl.xboxlive.com${path}`), upstream);
        expect(response.status).toBe(400);
      }
      expect(upstream).not.toHaveBeenCalled();
    });
  });

  describe("xbox.com's game search", () => {
    const SEARCH = "/relay/emerald.xboxservices.com/xboxcomfd/search/games?locale=en-GB&query=moss";
    const answer = {
      searchResults: { moss: { products: [{ productId: "9AAAAAAAAAA1" }] } },
      productSummaries: [
        {
          productId: "9AAAAAAAAAA1",
          title: "Moss Garden",
          productKind: "Game",
          availableOn: ["XboxOne", "XboxSeriesX", 7],
          images: {
            boxArt: { url: "https://store-images.s-microsoft.com/image/box" },
            poster: { url: "https://store-images.s-microsoft.com/image/poster" },
          },
          description: "A very long description the app never shows.",
          specificPrices: { purchaseable: [{ listPrice: 19.99 }] },
        },
        { productId: "9AAAAAAAAAA2", title: "Pocket Kettle", images: {} },
        { productId: "9AAAAAAAAAA3", title: "x".repeat(301) }, // too long to be a real name
        { title: "No ID" },
        null,
      ],
    };

    it("sends a random correlation ID and nothing from the browser, and passes back only what's shown", async () => {
      const upstream = fakeUpstream(JSON.stringify(answer), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "t=1" },
      });
      const response = await relay(
        request(SEARCH, {
          headers: { Authorization: "XBL3.0 x=hash;token", Cookie: "secret=1" },
        }),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(await response.json()).toEqual({
        products: [
          {
            productId: "9AAAAAAAAAA1",
            title: "Moss Garden",
            kind: "Game",
            availableOn: ["XboxOne", "XboxSeriesX"],
            image: "https://store-images.s-microsoft.com/image/box",
          },
          { productId: "9AAAAAAAAAA2", title: "Pocket Kettle", availableOn: [] },
        ],
      });
      const [url, init] = upstream.mock.calls[0] ?? [];
      expect(url).toBe(
        "https://emerald.xboxservices.com/xboxcomfd/search/games?locale=en-GB&query=moss",
      );
      const sent = new Headers(init?.headers);
      expect([...sent.keys()].sort()).toEqual(["accept", "ms-cv"]);
      expect(sent.get("ms-cv")).toMatch(/^[0-9a-f]{16}\.0$/);
      // A new one each time: nothing to tie searches together.
      await relay(request(SEARCH), upstream);
      const again = new Headers(upstream.mock.calls[1]?.[1]?.headers).get("ms-cv");
      expect(again).not.toBe(sent.get("ms-cv"));
    });

    it("refuses anything but the search, and anything but JSON", async () => {
      const html = fakeUpstream("<html>", { headers: { "Content-Type": "text/html" } });
      expect((await relay(request(SEARCH), html)).status).toBe(502);
      const broken = fakeUpstream("{not json", { headers: { "Content-Type": "application/json" } });
      expect((await relay(request(SEARCH), broken)).status).toBe(502);
      for (const path of [
        "/relay/emerald.xboxservices.com/xboxcomfd/browse",
        "/relay/emerald.xboxservices.com/xboxcomfd/search/games/../../users",
        "/relay/emerald.xboxservices.com/",
      ]) {
        expect((await relay(request(path), html)).status).toBe(400);
      }
      expect(html).toHaveBeenCalledTimes(1);
    });

    it("passes on a failure's status and when to retry, and nothing else", async () => {
      const upstream = fakeUpstream('{"MissingHeader":["x"]}', {
        status: 429,
        headers: { "Retry-After": "3", "Content-Type": "application/json" },
      });
      const response = await relay(request(SEARCH), upstream);
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("3");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    });
  });

  describe("searches for cover art", () => {
    const STEAM = "/relay/store.steampowered.com/api/storesearch/?term=l.a.%20noire&cc=gb";
    const MS = "/relay/storeedgefd.dsx.mp.microsoft.com/v9.0/search?query=skyrim";

    it("sends nothing from the browser, and returns only the JSON answer", async () => {
      const upstream = fakeUpstream('{"items":[]}', {
        headers: { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "t=1" },
      });
      const response = await relay(
        request(STEAM, {
          headers: {
            Authorization: "XBL3.0 x=hash;token",
            Cookie: "secret=1",
            "Sec-Fetch-Site": "same-origin",
          },
        }),
        upstream,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ items: [] });
      expect([...response.headers.keys()].sort()).toEqual([
        "cache-control",
        "content-security-policy",
        "content-type",
        "referrer-policy",
        "x-content-type-options",
      ]);
      expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
      const [url, init] = upstream.mock.calls[0] ?? [];
      expect(url).toBe("https://store.steampowered.com/api/storesearch/?term=l.a.%20noire&cc=gb");
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      expect([...new Headers(init?.headers).keys()]).toEqual(["accept"]);
    });

    it("reaches Microsoft Store search and Steam's game details too", async () => {
      const upstream = fakeUpstream("{}", { headers: { "Content-Type": "application/json" } });
      for (const path of [MS, "/relay/store.steampowered.com/api/appdetails?appids=110800"]) {
        expect((await relay(request(path), upstream)).status).toBe(200);
      }
    });

    it("refuses anything but the searches, and anything but JSON", async () => {
      const upstream = fakeUpstream("<html>", { headers: { "Content-Type": "text/html" } });
      expect((await relay(request(STEAM), upstream)).status).toBe(502);
      for (const path of [
        "/relay/store.steampowered.com/login/",
        "/relay/store.steampowered.com/api/storesearch/../../account",
        "/relay/storeedgefd.dsx.mp.microsoft.com/v9.0/pages/x",
        "/relay/steamcommunity.com/api/storesearch/",
      ]) {
        expect((await relay(request(path), upstream)).status).toBe(400);
      }
    });

    it("passes on being asked to slow down, without letting it be kept", async () => {
      const upstream = fakeUpstream("busy", { status: 429, headers: { "Retry-After": "2" } });
      const response = await relay(request(MS), upstream);
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("2");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe("");
    });
  });
});
