import { expect, it } from "vitest";
import { cleanGoals, storeGameGoal, unplayedTitle } from "../src/hunt";
import {
  StoreError,
  sameName,
  searchStore,
  storeGames,
  storePage,
  storeTitle,
  titleOf,
} from "../src/storeGames";

const card = (ProductId: string, Title: string, extra: object = {}) => ({
  ProductId,
  Title,
  GamingOptionsXboxLive: true,
  Images: [
    { ImageType: "Poster", Url: `https://store-images.s-microsoft.com/image/poster-${ProductId}` },
    { ImageType: "BoxArt", Url: `https://store-images.s-microsoft.com/image/box-${ProductId}` },
  ],
  ...extra,
});

it("finds whole games with Xbox features, each name once", () => {
  const found = storeGames({
    Payload: {
      SearchResults: [
        card("9AAAAAAAAAA1", "Moss Garden™"),
        card("9AAAAAAAAAA2", "Moss Garden"), // the same game, sold again
        card("9AAAAAAAAAA3", "Moss Garden: Night Bloom", { ParentId: "9AAAAAAAAAA1" }), // add-on
        card("9AAAAAAAAAA4", "Pocket Kettle", { GamingOptionsXboxLive: false }),
        card("bad id", "Odd"),
        card("9AAAAAAAAAA5", "Lantern Fox", { Images: [] }),
      ],
    },
  });
  expect(found).toEqual([
    {
      productId: "9AAAAAAAAAA1",
      name: "Moss Garden™",
      imageUrl: "https://store-images.s-microsoft.com/image/box-9AAAAAAAAAA1",
    },
    { productId: "9AAAAAAAAAA5", name: "Lantern Fox", imageUrl: undefined },
  ]);
  expect(storeGames(null)).toEqual([]);
  expect(storeGames({ Payload: {} })).toEqual([]);
});

it("tells names apart only by what matters", () => {
  expect(sameName("Moss  Garden™: Deluxe")).toBe(sameName("moss garden deluxe"));
});

it("searches through the relay, sending only what you typed", async () => {
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    return Response.json({ Payload: { SearchResults: [card("9AAAAAAAAAA1", "Moss Garden")] } });
  }) as typeof fetch;
  const found = await searchStore("  moss  ", fetcher);
  expect(found.map((g) => g.name)).toEqual(["Moss Garden"]);
  expect(asked).toEqual([
    "/relay/storeedgefd.dsx.mp.microsoft.com/v9.0/search?market=GB&locale=en-GB&query=moss&mediaType=games",
  ]);
  const down = (async () => new Response(null, { status: 503 })) as typeof fetch;
  await expect(searchStore("moss", down)).rejects.toThrow(StoreError);
});

it("reads a game's Xbox title ID and whether it has achievements", async () => {
  const product = (type: string, attributes: string[] | null, titleId = "1234567890") => ({
    Products: [
      {
        ProductType: type,
        AlternateIds: [
          { IdType: "LegacyWindowsStoreProductId", Value: "x" },
          { IdType: "XboxTitleId", Value: titleId },
        ],
        Properties: { Attributes: attributes?.map((Name) => ({ Name })) },
      },
    ],
  });
  expect(titleOf(product("Game", ["XboxLive", "XblAchievements"]))).toEqual({
    titleId: "1234567890",
    hasAchievements: true,
  });
  expect(titleOf(product("Game", null))).toEqual({
    titleId: "1234567890",
    hasAchievements: false,
  });
  expect(titleOf(product("Durable", ["XblAchievements"])).titleId).toBeUndefined(); // an add-on
  expect(titleOf(product("Game", [], "12ab")).titleId).toBeUndefined();
  expect(titleOf({})).toEqual({ titleId: undefined, hasAchievements: false });

  const fetcher = (async (url: string) => {
    expect(url).toBe(
      "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=9AAAAAAAAAA1&market=GB&languages=en-GB",
    );
    return Response.json(product("Game", ["XblAchievements"]));
  }) as typeof fetch;
  expect((await storeTitle("9AAAAAAAAAA1", fetcher)).titleId).toBe("1234567890");
});

it("makes a goal of a game you've not played, and keeps its Store ID", () => {
  const game = {
    productId: "9AAAAAAAAAA1",
    name: "Moss Garden",
    imageUrl: "https://store-images.s-microsoft.com/image/box",
  };
  const goal = storeGameGoal("1234567890", game, Date.parse("2026-12-06T09:00:00Z"));
  expect(goal).toEqual({
    kind: "game",
    titleId: "1234567890",
    name: "Moss Garden",
    imageUrl: "https://store-images.s-microsoft.com/image/box",
    addedAt: "2026-12-06T09:00:00.000Z",
    productId: "9AAAAAAAAAA1",
  });
  expect(cleanGoals([goal])).toEqual([goal]);
  // A doctored Store ID is dropped; the goal is kept.
  expect(cleanGoals([{ ...goal, productId: "../../evil" }])[0]).not.toHaveProperty("productId");
  expect(storePage("9AAAAAAAAAA1")).toBe("https://www.xbox.com/en-GB/games/store/_/9AAAAAAAAAA1");
  // Standing in for it until you play it: a newer game, nothing unlocked.
  expect(unplayedTitle(goal)).toMatchObject({
    titleId: "1234567890",
    generation: "modern",
    currentGamerscore: 0,
    totalGamerscore: 0,
  });
});
