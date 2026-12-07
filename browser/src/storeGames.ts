/**
 * Finding games on the Xbox store, so you can hunt games you haven't played yet.
 *
 * Searching uses xbox.com's own search, which finds console versions and older games
 * (Xbox 360 ones you can still play) that the Microsoft Store's search, PC games only,
 * doesn't. It doesn't let other websites read its answers, so it goes through the relay,
 * which passes back only what's shown. Only what you type is sent: nothing about you. A
 * game's Xbox title ID (the same one your game history uses) is only in its full catalogue
 * entry, which is big, so that's looked up just for the game you add.
 */
import { AppError } from "./errors";
import { connected } from "./network";
import { relayUrl } from "./xbox/api";

export const STORE_SEARCH_URL = "https://emerald.xboxservices.com/xboxcomfd/search/games";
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
  is360: boolean; // an Xbox 360 game you can play on newer consoles: titleId is its 360 one
}

export class StoreError extends AppError {
  override name = "StoreError";
  constructor(readonly status: number) {
    super(`The Xbox store didn't answer (${status}).`);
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

/** Games on the Xbox store matching what you typed: whole games on Xbox consoles. */
export async function searchStore(
  query: string,
  fetcher: typeof fetch = connected,
  signal?: AbortSignal,
): Promise<StoreGame[]> {
  const params = new URLSearchParams({ locale: "en-GB", query: query.trim() });
  const response = await fetcher(relayUrl(`${STORE_SEARCH_URL}?${params}`), {
    signal: signal ?? null,
  });
  if (!response.ok) throw new StoreError(response.status);
  return storeGames(await response.json());
}

// Xbox consoles, as xbox.com names them. Games only on PC (or only streamed) are left out:
// a PC version can have its publisher's achievements rather than Xbox's.
const CONSOLES = new Set(["Xbox360", "XboxOne", "XboxSeriesX"]);

interface RawProduct {
  productId?: unknown;
  title?: unknown;
  kind?: unknown;
  availableOn?: unknown;
  image?: unknown;
}

/** The games in a search's answer (as the relay passes it back), in its order, each name once. */
export function storeGames(body: unknown): StoreGame[] {
  const products = (body as { products?: unknown } | null)?.products;
  if (!Array.isArray(products)) return [];
  const seen = new Set<string>();
  const games: StoreGame[] = [];
  for (const p of products as RawProduct[]) {
    if (!isProductId(p?.productId) || typeof p.title !== "string") continue;
    // Add-ons ("Durable"), demos, and games not on Xbox consoles are left out.
    if (p.kind !== "Game" || /\bdemo\b/i.test(p.title)) continue;
    const on = Array.isArray(p.availableOn) ? p.availableOn : [];
    if (!on.some((device) => CONSOLES.has(device))) continue;
    const name = sameName(p.title);
    if (seen.has(name)) continue; // the same game sold twice (another edition's own listing, say)
    seen.add(name);
    const picture =
      typeof p.image === "string" && p.image.startsWith("https://") ? p.image : undefined;
    games.push({ productId: p.productId, name: p.title, imageUrl: picture });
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

const withoutBundle = ({ titleId, hasAchievements, is360 }: StoreProduct): StoreTitle => ({
  titleId,
  hasAchievements,
  is360,
});

async function storeProduct(productId: string, fetcher: typeof fetch): Promise<StoreProduct> {
  const params = new URLSearchParams({ bigIds: productId, market: "GB", languages: "en-GB" });
  const response = await fetcher(`${STORE_PRODUCTS_URL}?${params}`);
  if (!response.ok) throw new StoreError(response.status);
  return productOf(await response.json());
}

interface RawCatalogueProduct {
  ProductType?: unknown;
  AlternateIds?: { IdType?: unknown; Value?: unknown }[];
  Properties?: {
    Attributes?: { Name?: unknown }[] | null;
    PackageIdentityName?: unknown;
    ProductGroupName?: unknown;
  };
  DisplaySkuAvailabilities?: {
    Sku?: { Properties?: { BundledSkus?: { BigId?: unknown; IsPrimary?: unknown }[] | null } };
  }[];
}

/** What a catalogue entry says, including the main game in it, if it's a bundle. */
export interface StoreProduct extends StoreTitle {
  bundled: string | undefined;
}

export function productOf(body: unknown): StoreProduct {
  const product = (body as { Products?: RawCatalogueProduct[] } | null)?.Products?.[0];
  const id = product?.AlternateIds?.find((alt) => alt?.IdType === "XboxTitleId")?.Value;
  const titleId = typeof id === "string" && /^\d{1,12}$/.test(id) ? id : undefined;
  const attributes = product?.Properties?.Attributes ?? [];
  const skus = product?.DisplaySkuAvailabilities?.[0]?.Sku?.Properties?.BundledSkus ?? [];
  const primary = skus.find((sku) => sku?.IsPrimary === true)?.BigId;
  const isGame = product?.ProductType === "Game";
  const original = xbox360TitleId(product);
  return {
    titleId: isGame ? (original ?? titleId) : undefined,
    is360: isGame && original !== undefined,
    // Newer games say XblAchievements; older ones (Far Cry 4, say) only say XboxLive.
    hasAchievements: attributes.some(
      (a) => a?.Name === "XblAchievements" || a?.Name === "XboxLive",
    ),
    bundled: isGame && isProductId(primary) && primary !== productIdOf(body) ? primary : undefined,
  };
}

/**
 * An Xbox 360 game you can play on newer consoles is sold wrapped in a newer package, with
 * the package's own title ID. Your game history, and the game's achievements, use the
 * original 360 one, which only shows in the catalogue's group name, in hexadecimal:
 * "[Fission] Halo 3 (4D5307E6)".
 */
function xbox360TitleId(product: RawCatalogueProduct | undefined): string | undefined {
  const properties = product?.Properties;
  const wrapped =
    typeof properties?.PackageIdentityName === "string" &&
    properties.PackageIdentityName.startsWith("Xbox360BackwardCompatibil.");
  const group = typeof properties?.ProductGroupName === "string" ? properties.ProductGroupName : "";
  const hex = /\(([0-9A-F]{8})\)$/i.exec(group)?.[1];
  return wrapped && hex ? String(Number.parseInt(hex, 16)) : undefined;
}

const productIdOf = (body: unknown) =>
  (body as { Products?: { ProductId?: unknown }[] } | null)?.Products?.[0]?.ProductId;

/** The game's page on the Xbox website, where you can see it or buy it. */
export const storePage = (productId: string) =>
  `https://www.xbox.com/en-GB/games/store/_/${productId}`;
