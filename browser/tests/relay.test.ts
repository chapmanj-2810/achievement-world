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
    expect([...response.headers.keys()].sort()).toEqual(["cache-control", "content-type"]);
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

  it("forwards POST bodies", async () => {
    const upstream = fakeUpstream();
    await relay(
      request("/relay/achievements.xboxlive.com/batch", {
        method: "POST",
        body: '{"a":1}',
        headers: { "Content-Type": "application/json" },
      }),
      upstream,
    );
    const init = upstream.mock.calls[0]?.[1];
    expect(init?.method).toBe("POST");
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('{"a":1}');
  });

  it.each([
    ["/relay/example.com/x", "not an Xbox service"],
    ["/relay/xboxlive.com.evil.example/x", "only looks like Xbox"],
    ["/relay/evil.example/profile.xboxlive.com/x", "Xbox only in the path"],
    ["/relay/", "no service at all"],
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

  it("refuses methods it doesn't need", async () => {
    const response = await relay(
      request("/relay/profile.xboxlive.com/x", { method: "DELETE" }),
      fakeUpstream(),
    );
    expect(response.status).toBe(405);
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
      const post = request(`/relay/download.xbox.com${BOX_ART}`, { method: "POST", body: "x" });
      expect((await relay(post, upstream)).status).toBe(400);
    });

    it("passes on a missing image as missing", async () => {
      const upstream = fakeUpstream("", { status: 404, headers: { "Content-Type": "text/html" } });
      expect((await relay(request(`/relay/download.xbox.com${BOX_ART}`), upstream)).status).toBe(
        404,
      );
    });
  });
});
