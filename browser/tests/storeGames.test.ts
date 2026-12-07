import { expect, it } from "vitest";
import { cleanGoals, storeGameGoal, unplayedTitle } from "../src/hunt";
import {
  productOf,
  StoreError,
  sameName,
  searchStore,
  storeGames,
  storePage,
  storeTitle,
} from "../src/storeGames";

const product = (productId: string, title: string, extra: object = {}) => ({
  productId,
  title,
  kind: "Game",
  availableOn: ["XboxOne", "XboxSeriesX"],
  image: `https://store-images.s-microsoft.com/image/box-${productId}`,
  ...extra,
});

it("finds whole games on Xbox consoles, each name once", () => {
  const found = storeGames({
    products: [
      product("9AAAAAAAAAA1", "Moss Garden™"),
      product("9AAAAAAAAAA2", "Moss Garden"), // the same game, sold again
      product("9AAAAAAAAAA3", "Moss Garden: Night Bloom", { kind: "Durable" }), // add-on
      product("9AAAAAAAAAA4", "Pocket Kettle", { availableOn: ["PC"] }), // PC only
      product("9AAAAAAAAAA6", "Pocket Kettle Demo"),
      product("9AAAAAAAAAA7", "Cloud Kettle", { availableOn: ["XCloud"] }), // streamed only
      product("bad id", "Odd"),
      product("9AAAAAAAAAA5", "Lantern Fox", { availableOn: ["Xbox360"], image: "http://x" }),
    ],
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
  expect(storeGames({ products: "no" })).toEqual([]);
});

it("tells names apart only by what matters", () => {
  expect(sameName("Moss  Garden™: Deluxe")).toBe(sameName("moss garden deluxe"));
});

it("searches through the relay, sending only what you typed", async () => {
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    return Response.json({ products: [product("9AAAAAAAAAA1", "Moss Garden")] });
  }) as typeof fetch;
  const found = await searchStore("  moss  ", fetcher);
  expect(found.map((g) => g.name)).toEqual(["Moss Garden"]);
  expect(asked).toEqual([
    "/relay/emerald.xboxservices.com/xboxcomfd/search/games?locale=en-GB&query=moss",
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
  expect(productOf(product("Game", ["XboxLive", "XblAchievements"]))).toEqual({
    titleId: "1234567890",
    hasAchievements: true,
    is360: false,
    bundled: undefined,
  });
  // Older games only say they have Xbox Live, which comes with achievements.
  expect(productOf(product("Game", ["XboxLive"])).hasAchievements).toBe(true);
  expect(productOf(product("Game", ["SinglePlayer"])).hasAchievements).toBe(false);
  expect(productOf(product("Game", null))).toEqual({
    titleId: "1234567890",
    hasAchievements: false,
    is360: false,
    bundled: undefined,
  });
  expect(productOf(product("Durable", ["XblAchievements"])).titleId).toBeUndefined(); // an add-on
  expect(productOf(product("Game", [], "12ab")).titleId).toBeUndefined();
  expect(productOf({})).toEqual({
    titleId: undefined,
    hasAchievements: false,
    is360: false,
    bundled: undefined,
  });

  const fetcher = (async (url: string) => {
    expect(url).toBe(
      "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=9AAAAAAAAAA1&market=GB&languages=en-GB",
    );
    return Response.json(product("Game", ["XblAchievements"]));
  }) as typeof fetch;
  expect((await storeTitle("9AAAAAAAAAA1", fetcher)).titleId).toBe("1234567890");
});

it("uses an Xbox 360 game's own title ID, not its newer package's", () => {
  // As the catalogue lists Halo 3, playable on newer consoles.
  const wrapped = (
    group: unknown,
    packageName: unknown = "Xbox360BackwardCompatibil.PrimaryHalo3",
  ) => ({
    Products: [
      {
        ProductType: "Game",
        AlternateIds: [{ IdType: "XboxTitleId", Value: "867765860" }],
        Properties: {
          Attributes: [{ Name: "XboxLive" }],
          PackageIdentityName: packageName,
          ProductGroupName: group,
        },
      },
    ],
  });
  expect(productOf(wrapped("[Fission] Halo 3 (4D5307E6)"))).toEqual({
    titleId: "1297287142", // 0x4D5307E6: the one your game history uses
    hasAchievements: true,
    is360: true,
    bundled: undefined,
  });
  // Anything else keeps the package's own ID.
  for (const odd of [
    wrapped("Halo 3"),
    wrapped("[Fission] Halo 3 (4D5307E)"),
    wrapped(42),
    wrapped("[Fission] Halo 3 (4D5307E6)", "Microsoft.Halo3"),
  ]) {
    expect(productOf(odd)).toMatchObject({ titleId: "867765860", is360: false });
  }
});

it("makes a goal of an Xbox 360 game you've not played, so its list is asked for the 360 way", () => {
  const game = { productId: "BSXZVK24CMR3", name: "Halo 3", imageUrl: undefined };
  const goal = storeGameGoal("1297287142", game, Date.parse("2026-12-07T09:00:00Z"), true);
  expect(goal.generation).toBe("xbox360");
  expect(cleanGoals([goal])).toEqual([goal]);
  expect(cleanGoals([{ ...goal, generation: "xbox" }])[0]).not.toHaveProperty("generation");
  expect(unplayedTitle(goal).generation).toBe("xbox360");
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

it("finds the game inside an edition, which has no title ID of its own", async () => {
  const edition = {
    Products: [
      {
        ProductId: "9AAAAAAAAAA7",
        ProductType: "Game",
        AlternateIds: [],
        Properties: { Attributes: [] },
        DisplaySkuAvailabilities: [
          {
            Sku: {
              Properties: {
                BundledSkus: [
                  { BigId: "9AAAAAAAAAA8", IsPrimary: false }, // a soundtrack, say
                  { BigId: "9AAAAAAAAAA1", IsPrimary: true },
                ],
              },
            },
          },
        ],
      },
    ],
  };
  const game = {
    Products: [
      {
        ProductId: "9AAAAAAAAAA1",
        ProductType: "Game",
        AlternateIds: [{ IdType: "XboxTitleId", Value: "1234567890" }],
        Properties: { Attributes: [{ Name: "XblAchievements" }] },
      },
    ],
  };
  expect(productOf(edition).bundled).toBe("9AAAAAAAAAA1");
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    const id = new URL(url).searchParams.get("bigIds") ?? "";
    asked.push(id);
    return Response.json(id === "9AAAAAAAAAA7" ? edition : game);
  }) as typeof fetch;
  expect(await storeTitle("9AAAAAAAAAA7", fetcher)).toEqual({
    titleId: "1234567890",
    hasAchievements: true,
    is360: false,
  });
  expect(asked).toEqual(["9AAAAAAAAAA7", "9AAAAAAAAAA1"]);
});
