/**
 * Finding games on the Microsoft Store, so you can hunt games you haven't played yet.
 *
 * Searching uses the Store's own search, which doesn't let other websites read its answers,
 * so it goes through the relay. Only what you type is sent: nothing about you. A game's Xbox
 * title ID (the same one your game history uses) is only in its full catalogue entry, which
 * is big, so that's looked up just for the game you add.
 */
import { AppError } from "./errors";
import { connected } from "./network";
import { relayUrl } from "./xbox/api";

export const STORE_SEARCH_URL = "https://storeedgefd.dsx.mp.microsoft.com/v9.0/search";
export const STORE_PRODUCTS_URL = "https://displaycatalog.mp.microsoft.com/v7.0/products";
export const STORE_RESULTS = 10;

/** A game found on the Store: enough to show it. */
export interface StoreGame {
  productId: string; // the Store's own ID, e.g. 9N116V0599HB
  name: string;
  imageUrl: string | undefined;
}

/** What the Store says about a game you're adding. */
export interface StoreTitle {
  titleId: string | undefined; // its Xbox title ID; undefined if it has none
  hasAchievements: boolean;
}

export class StoreError extends AppError {
  override name = "StoreError";
  constructor(readonly status: number) {
    super(`The Microsoft Store didn't answer (${status}).`);
  }
}

/** Store product IDs are 12 letters and digits. Anything else is left alone. */
export const isProductId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9A-Z]{12}$/.test(value);

/** A name, for telling repeats apart: "Halo Infinite™" and "HALO INFINITE" are the same. */
export const sameName = (name: string) =>
  name
    .toLocaleLowerCase("en-GB")
    .replace(/[™®©:]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Games on the Store matching what you typed: whole games with Xbox features, not add-ons. */
export async function searchStore(
  query: string,
  fetcher: typeof fetch = connected,
  signal?: AbortSignal,
): Promise<StoreGame[]> {
  const params = new URLSearchParams({
    market: "GB",
    locale: "en-GB",
    query: query.trim(),
    mediaType: "games",
  });
  const response = await fetcher(relayUrl(`${STORE_SEARCH_URL}?${params}`), {
    signal: signal ?? null,
  });
  if (!response.ok) throw new StoreError(response.status);
  return storeGames(await response.json());
}

interface RawCard {
  ProductId?: unknown;
  Title?: unknown;
  ParentId?: unknown; // add-ons (DLC) belong to a game
  GamingOptionsXboxLive?: unknown;
  Images?: { ImageType?: unknown; Url?: unknown }[];
}

/** The games in a Store search's answer, in its order, each name once. */
export function storeGames(body: unknown): StoreGame[] {
  const cards = (body as { Payload?: { SearchResults?: unknown } } | null)?.Payload?.SearchResults;
  if (!Array.isArray(cards)) return [];
  const seen = new Set<string>();
  const games: StoreGame[] = [];
  for (const card of cards as RawCard[]) {
    if (!isProductId(card?.ProductId) || typeof card.Title !== "string") continue;
    // Add-ons, and things without Xbox features (so no achievements), are left out.
    if (card.ParentId || card.GamingOptionsXboxLive !== true) continue;
    const name = sameName(card.Title);
    if (seen.has(name)) continue; // the same game sold twice (PC and console, say)
    seen.add(name);
    const images = Array.isArray(card.Images) ? card.Images : [];
    const picture = ["BoxArt", "Poster"]
      .map((type) => images.find((image) => image?.ImageType === type)?.Url)
      .find((url): url is string => typeof url === "string" && url.startsWith("https://"));
    games.push({ productId: card.ProductId, name: card.Title, imageUrl: picture });
    if (games.length === STORE_RESULTS) break;
  }
  return games;
}

/**
 * A Store game's Xbox title ID, and whether it has achievements. Editions ("Deluxe Edition")
 * are bundles with no title ID of their own, so the game at the heart of one is asked for.
 */
export async function storeTitle(
  productId: string,
  fetcher: typeof fetch = connected,
): Promise<StoreTitle> {
  const product = await storeProduct(productId, fetcher);
  if (!product.titleId && product.bundled) {
    return withoutBundle(await storeProduct(product.bundled, fetcher));
  }
  return withoutBundle(product);
}

const withoutBundle = ({ titleId, hasAchievements }: StoreProduct): StoreTitle => ({
  titleId,
  hasAchievements,
});

async function storeProduct(productId: string, fetcher: typeof fetch): Promise<StoreProduct> {
  const params = new URLSearchParams({ bigIds: productId, market: "GB", languages: "en-GB" });
  const response = await fetcher(`${STORE_PRODUCTS_URL}?${params}`);
  if (!response.ok) throw new StoreError(response.status);
  return productOf(await response.json());
}

interface RawProduct {
  ProductType?: unknown;
  AlternateIds?: { IdType?: unknown; Value?: unknown }[];
  Properties?: { Attributes?: { Name?: unknown }[] | null };
  DisplaySkuAvailabilities?: {
    Sku?: { Properties?: { BundledSkus?: { BigId?: unknown; IsPrimary?: unknown }[] | null } };
  }[];
}

/** What a catalogue entry says, including the main game in it, if it's a bundle. */
export interface StoreProduct extends StoreTitle {
  bundled: string | undefined;
}

export function productOf(body: unknown): StoreProduct {
  const product = (body as { Products?: RawProduct[] } | null)?.Products?.[0];
  const id = product?.AlternateIds?.find((alt) => alt?.IdType === "XboxTitleId")?.Value;
  const titleId = typeof id === "string" && /^\d{1,12}$/.test(id) ? id : undefined;
  const attributes = product?.Properties?.Attributes ?? [];
  const skus = product?.DisplaySkuAvailabilities?.[0]?.Sku?.Properties?.BundledSkus ?? [];
  const primary = skus.find((sku) => sku?.IsPrimary === true)?.BigId;
  const isGame = product?.ProductType === "Game";
  return {
    titleId: isGame ? titleId : undefined,
    // Newer games say XblAchievements; older ones (Far Cry 4, say) only say XboxLive.
    hasAchievements: attributes.some(
      (a) => a?.Name === "XblAchievements" || a?.Name === "XboxLive",
    ),
    bundled: isGame && isProductId(primary) && primary !== productIdOf(body) ? primary : undefined,
  };
}

const productIdOf = (body: unknown) =>
  (body as { Products?: { ProductId?: unknown }[] } | null)?.Products?.[0]?.ProductId;

/** The game's page on the Xbox website, where you can see it or buy it. */
export const storePage = (productId: string) =>
  `https://www.xbox.com/en-GB/games/store/_/${productId}`;
