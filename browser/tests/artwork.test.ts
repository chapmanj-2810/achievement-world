import { describe, expect, it } from "vitest";
import {
  ARTWORK_KEY,
  ArtworkFinder,
  ArtworkUnavailable,
  MISS_KEPT_FOR_MS,
  MS_PRODUCTS_URL,
  MS_SEARCH_URL,
  matchStoreTitle,
  STEAM_DETAILS_URL,
  STEAM_SEARCH_URL,
  storeProducts,
  WIKIPEDIA_API_URL,
  WIKIPEDIA_MEDIA_URL,
} from "../src/artwork";
import { MemoryStore } from "../src/storage";
import { relayUrl } from "../src/xbox/api";
import { fakeFetch, json, type Route, SITE } from "./fakes";

const MS_SEARCH = SITE + relayUrl(MS_SEARCH_URL);
const STEAM_SEARCH = SITE + relayUrl(STEAM_SEARCH_URL);
const STEAM_DETAILS = SITE + relayUrl(STEAM_DETAILS_URL);
const EN_SHOT = "//upload.wikimedia.org/wikipedia/en/d/d4/Gameplay.jpg";

describe("matchStoreTitle", () => {
  it.each([
    ["Skyrim", "The Elder Scrolls V: Skyrim Special Edition (PC)", true],
    ["Tomb Raider", "Tomb Raider: Definitive Edition", true],
    ["Bulletstorm™", "Bulletstorm: Full Clip Edition", true],
    ["Batman: Arkham Asylum", "Batman: Arkham Asylum Game of the Year Edition", true],
    ["Red Faction: Guerrilla", "Red Faction Guerrilla Steam Edition", true],
    ["L.A. Noire", "L.A. Noire", false],
    ["Assassin’s Creed", "Assassin's Creed", false],
  ])("matches %s to %s", (game, candidate, isReRelease) => {
    expect(matchStoreTitle(game, candidate)).toEqual({ isReRelease });
  });

  it.each([
    ["Homefront", "Homefront®: The Revolution"], // a sequel
    ["Tomb Raider", "Shadow of the Tomb Raider"],
    ["Forza Motorsport 2", "Forza Motorsport Deluxe Edition"],
    ["Skyrim", "Skyrim Special Edition + Fallout 4 G.O.T.Y Bundle"],
    ["Tomb Raider", "Tomb Raider: Definitive Survivor Trilogy"],
    ["LEGO Marvel", "LEGO® Marvel Super Heroes 2 - Runaways"],
  ])("doesn't match %s to %s", (game, candidate) => {
    expect(matchStoreTitle(game, candidate)).toBeUndefined();
  });
});

it("finds store products however deeply the search nests them", () => {
  const results = {
    Payload: {
      SearchResults: [{ ProductId: "A", Title: "One" }],
      Other: [[{ ProductId: "B", Title: "Two" }]],
    },
  };
  expect([...storeProducts(results)]).toEqual([
    ["A", "One"],
    ["B", "Two"],
  ]);
});

// --- Finding ------------------------------------------------------------------------

const msSearch = (...titles: [string, string][]) =>
  json({ Payload: { SearchResults: titles.map(([ProductId, Title]) => ({ ProductId, Title })) } });

const NOTHING: Record<string, Route> = {
  [MS_SEARCH]: () => msSearch(),
  [STEAM_SEARCH]: () => json({ items: [] }),
  [WIKIPEDIA_API_URL]: () => json({ query: { pages: { "-1": { title: "x", missing: "" } } } }),
};

function wikipediaPage(title: string, images: string[]): Record<string, Route> {
  return {
    [WIKIPEDIA_API_URL]: () => json({ query: { pages: { "1": { title, pageprops: {} } } } }),
    [WIKIPEDIA_MEDIA_URL + title.replace(/ /g, "_")]: () =>
      json({
        items: images.map((src) => ({
          type: "image",
          title: `File:${src.split("/").at(-1)}`,
          srcset: [{ src: "//small" }, { src }],
        })),
      }),
  };
}

function steamApp(id: number, name: string, released: string, shot: string) {
  return {
    [STEAM_SEARCH]: () => json({ items: [{ id, name }] }),
    [STEAM_DETAILS]: () =>
      json({
        [id]: { data: { release_date: { date: released }, screenshots: [{ path_full: shot }] } },
      }),
  };
}

function setUp(routes: Record<string, Route>) {
  const store = new MemoryStore();
  const fetcher = fakeFetch({ ...NOTHING, ...routes });
  let time = Date.parse("2026-12-03T12:00:00Z");
  const slept: number[] = [];
  const finder = new ArtworkFinder(
    store,
    fetcher,
    () => time,
    async (ms) => void slept.push(ms),
  );
  return {
    store,
    fetcher,
    finder,
    slept,
    later: (ms: number) => {
      time += ms;
    },
  };
}

describe("ArtworkFinder", () => {
  it("uses a Microsoft Store re-release, skipping bundles", async () => {
    const { finder, fetcher } = setUp({
      [MS_SEARCH]: () =>
        msSearch(
          ["BUNDLE", "Skyrim Special Edition + Fallout 4 Bundle"],
          ["SSE", "The Elder Scrolls V: Skyrim Special Edition"],
        ),
      [MS_PRODUCTS_URL]: () =>
        json({
          Products: [
            {
              MarketProperties: [{ OriginalReleaseDate: "2016-10-27T00:00:00Z" }],
              LocalizedProperties: [
                {
                  Images: [
                    { ImagePurpose: "BoxArt", Uri: "//store-images.s-microsoft.com/box" },
                    { ImagePurpose: "Screenshot", Uri: "//store-images.s-microsoft.com/shot" },
                  ],
                },
              ],
            },
          ],
        }),
    });
    expect(await finder.find("Skyrim")).toBe("https://store-images.s-microsoft.com/shot");
    const urls = fetcher.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.startsWith(MS_PRODUCTS_URL))).toEqual([
      `${MS_PRODUCTS_URL}?bigIds=SSE&market=GB&languages=en-GB`,
    ]);
    // The search goes through the relay; the product catalogue is asked directly.
    expect(urls[0]).toMatch(/^\/relay\/storeedgefd\.dsx\.mp\.microsoft\.com\/v9\.0\/search\?/);
  });

  it("uses a Steam release of the original game", async () => {
    const { finder } = setUp(
      steamApp(1, "L.A. Noire", "Nov 8, 2011", "https://steam/la-noire.jpg"),
    );
    expect(await finder.find("L.A. Noire")).toBe("https://steam/la-noire.jpg");
  });

  it("skips a newer game that only shares the name", async () => {
    const { finder } = setUp({
      ...steamApp(9, "Game Room", "4 Mar, 2025", "https://steam/new-game.jpg"),
      ...wikipediaPage("Game Room", []),
    });
    expect(await finder.find("Game Room")).toBeUndefined();
  });

  it("uses Wikipedia's gameplay screenshot, not the cover, logos or free photos", async () => {
    const { finder } = setUp(
      wikipediaPage("Forza Motorsport 2", [
        "//upload.wikimedia.org/wikipedia/en/a/a1/Forza2_screenshot_lead.jpg", // the lead image
        "//upload.wikimedia.org/wikipedia/commons/b/b2/Developer_photo.jpg",
        "//upload.wikimedia.org/wikipedia/en/c/c3/Forza_logo.png",
        EN_SHOT,
      ]),
    );
    expect(await finder.find("Forza Motorsport 2")).toBe(`https:${EN_SHOT}`);
  });

  it("asks Wikipedia for the video game's article first, and in a way a website may read", async () => {
    const { finder, fetcher } = setUp(wikipediaPage("Wheelman", []));
    await finder.find("Wheelman");
    const asked = fetcher.mock.calls
      .map(([url]) => new URL(String(url), SITE))
      .find((url) => url.href.startsWith(WIKIPEDIA_API_URL));
    expect(asked?.searchParams.get("titles")).toBe("Wheelman (video game)");
    expect(asked?.searchParams.get("origin")).toBe("*");
  });

  it("keeps what it found for good, and misses for 30 days", async () => {
    const { finder, fetcher, later } = setUp(
      wikipediaPage("Kinect Sports", ["//x/en/cover.png", EN_SHOT]),
    );
    expect(await finder.find("Kinect Sports")).toBe(`https:${EN_SHOT}`);
    const {
      finder: other,
      fetcher: otherFetcher,
      later: otherLater,
    } = setUp(wikipediaPage("Wheelman", []));
    expect(await other.find("Wheelman")).toBeUndefined();
    const [calls, otherCalls] = [fetcher.mock.calls.length, otherFetcher.mock.calls.length];

    later(MISS_KEPT_FOR_MS * 10);
    expect(await finder.find("Kinect Sports")).toBe(`https:${EN_SHOT}`);
    expect(fetcher.mock.calls.length).toBe(calls);

    otherLater(MISS_KEPT_FOR_MS - 1);
    expect(await other.find("Wheelman")).toBeUndefined();
    expect(otherFetcher.mock.calls.length).toBe(otherCalls);
    otherLater(2);
    await other.find("Wheelman");
    expect(otherFetcher.mock.calls.length).toBeGreaterThan(otherCalls);
  });

  it("doesn't keep a miss when a service was busy, so it's tried again", async () => {
    const { finder, store } = setUp({ [MS_SEARCH]: () => new Response(null, { status: 429 }) });
    await expect(finder.find("FIFA 14")).rejects.toThrow(ArtworkUnavailable);
    expect(await store.keys()).not.toContain(`${ARTWORK_KEY}fifa 14`);
  });

  it("doesn't keep a miss when offline", async () => {
    const { finder, store } = setUp({
      [WIKIPEDIA_API_URL]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await expect(finder.find("Wheelman")).rejects.toThrow(ArtworkUnavailable);
    expect(await store.keys()).toEqual([]);
  });

  it("still uses a later source when an earlier one is down", async () => {
    const { finder } = setUp({
      [MS_SEARCH]: () => new Response(null, { status: 503 }),
      ...wikipediaPage("Kinect Sports", ["//x/en/cover.png", EN_SHOT]),
    });
    expect(await finder.find("Kinect Sports")).toBe(`https:${EN_SHOT}`);
  });

  it("counts a source refusing the search as nothing found there", async () => {
    const { finder, store } = setUp({ [MS_SEARCH]: () => new Response(null, { status: 400 }) });
    expect(await finder.find("Wheelman")).toBeUndefined();
    expect(await store.keys()).toEqual([`${ARTWORK_KEY}wheelman`]);
  });

  it("waits briefly when asked to, then tries once more", async () => {
    let first = true;
    const page = wikipediaPage("PGR 4", ["//x/en/cover.jpg", EN_SHOT]);
    const { finder, slept } = setUp({
      ...page,
      [WIKIPEDIA_API_URL]: (request) => {
        if (!first) return (page[WIKIPEDIA_API_URL] as Route)(request);
        first = false;
        return new Response(null, { status: 429, headers: { "Retry-After": "2" } });
      },
    });
    expect(await finder.find("PGR 4")).toBe(`https:${EN_SHOT}`);
    expect(slept).toEqual([2000]);
  });

  it("doesn't wait long", async () => {
    const { finder, slept } = setUp({
      [WIKIPEDIA_API_URL]: () =>
        new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
    });
    await expect(finder.find("PGR 4")).rejects.toThrow(ArtworkUnavailable);
    expect(slept).toEqual([]);
  });
});
