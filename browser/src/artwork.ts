/**
 * Banner artwork for games Xbox has no store pictures for, found by searching for the
 * game's name, in order:
 *
 * 1. Microsoft Store: a remaster or PC release of the same game (Skyrim Special Edition).
 * 2. Steam: a PC release (L.A. Noire, Batman: Arkham Asylum GOTY Edition).
 * 3. English Wikipedia: the gameplay screenshot most game articles carry.
 *
 * Name matching is deliberately strict: a wrong game's picture is worse than none. What's
 * found is kept on this device for good, and "nothing found" for 30 days.
 */

import { connected } from "./network";
import type { Store } from "./storage";
import { relayUrl } from "./xbox/api";

// Microsoft Store search and Steam don't let other websites read their answers, so these
// go through the relay. The product catalogue and Wikipedia do.
export const MS_SEARCH_URL = "https://storeedgefd.dsx.mp.microsoft.com/v9.0/search";
export const MS_PRODUCTS_URL = "https://displaycatalog.mp.microsoft.com/v7.0/products";
export const STEAM_SEARCH_URL = "https://store.steampowered.com/api/storesearch/";
export const STEAM_DETAILS_URL = "https://store.steampowered.com/api/appdetails";
export const WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php";
export const WIKIPEDIA_MEDIA_URL = "https://en.wikipedia.org/api/rest_v1/page/media-list/";

export const ARTWORK_KEY = "artwork:";
export const MISS_KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
// An exact-name match to a newer release is usually a different game that happens to share
// the name (Steam's 2025 "Game Room"). Re-releases are fine: they carry an edition suffix.
export const LATEST_ORIGINAL_RELEASE_YEAR = 2015;
// Wikipedia limits how often anyone can ask, but usually only asks for a couple of seconds.
export const MAX_RETRY_AFTER_SECONDS = 5;

const EDITION_WORDS =
  "(?:special|definitive|complete|anniversary|deluxe|ultimate|enhanced|gold|" +
  "game of the year|goty|full clip|director'?s cut|collector'?s|standard|premium|steam)";
const EDITION_SUFFIX = new RegExp(
  `\\s*(?:[:\\-\\u2013]\\s*)?(?:(?:the\\s+)?${EDITION_WORDS}\\s+edition|remastered|goty)\\s*$`,
);
const NOT_A_GAME =
  /bundle|upgrade|season pass|\bdlc\b|\bpack\b|soundtrack|trilogy|collection|\+|\bdemo\b|dedicated server|\bsdk\b/i;
const PLATFORM_SUFFIX = /\((?:pc|xbox[^)]*|windows[^)]*|classic)\)/gi;
const NOT_A_SCREENSHOT = /logo|cover|box/i;
const SYMBOLS = /[™®©]/g;

// --- Name matching --------------------------------------------------------------

export function normalise(name: string): string {
  return name
    .replace(SYMBOLS, "")
    .replace(PLATFORM_SUFFIX, "")
    .replace(/’/g, "'")
    .toLowerCase()
    .trim();
}

function stripEditions(name: string): string {
  let shorter = name.replace(EDITION_SUFFIX, "").trim();
  while (shorter !== name) {
    name = shorter;
    shorter = name.replace(EDITION_SUFFIX, "").trim();
  }
  return name;
}

const words = (text: string) =>
  text
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .join(" ");

export interface Match {
  isReRelease: boolean; // matched only after dropping "Special Edition" and the like
}

/**
 * Whether a store listing is the same game as `game` (or a re-release of it). The listing
 * may add a series name in front ("The Elder Scrolls V: Skyrim") but not a subtitle after
 * ("Homefront: The Revolution" is a sequel, not Homefront).
 */
export function matchStoreTitle(game: string, candidate: string): Match | undefined {
  if (NOT_A_GAME.test(candidate)) return undefined;
  const wanted = words(stripEditions(normalise(game)));
  const plain = normalise(candidate);
  const core = stripEditions(plain);
  for (const text of [core, core.slice(core.lastIndexOf(":") + 1)]) {
    if (words(text) === wanted) return { isReRelease: core !== plain };
  }
  return undefined;
}

function year(text: string | null | undefined): number | undefined {
  const found = /\b(19|20)\d{2}\b/.exec(text ?? "");
  return found ? Number(found[0]) : undefined;
}

function acceptableRelease(match: Match, releaseDate: string | null | undefined): boolean {
  if (match.isReRelease) return true;
  const released = year(releaseDate);
  return released === undefined || released <= LATEST_ORIGINAL_RELEASE_YEAR;
}

// --- Finding ----------------------------------------------------------------------

/** A search couldn't be finished (a service was busy or unreachable): try again later. */
export class ArtworkUnavailable extends Error {}

/** A service said no. Busy (429) or broken (5xx) is worth retrying; anything else isn't. */
class LookupError extends Error {
  constructor(readonly status: number) {
    super(`Lookup failed (${status}).`);
  }
  get isTemporary() {
    return this.status === 429 || this.status >= 500;
  }
}

interface Kept {
  url: string | undefined;
  at: number;
}

type Query = Record<string, string>;

export class ArtworkFinder {
  constructor(
    private readonly store: Store,
    private readonly fetcher: typeof fetch = connected,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /**
   * A picture of the game, found by name, or undefined if there isn't a trustworthy one.
   * Throws ArtworkUnavailable if a service couldn't be asked; nothing is kept then.
   */
  async find(game: string): Promise<string | undefined> {
    const key = `${ARTWORK_KEY}${normalise(game)}`;
    const kept = await this.store.get<Kept>(key);
    if (kept && (kept.url || this.now() - kept.at < MISS_KEPT_FOR_MS)) return kept.url;
    const url = await this.search(game);
    await this.store.set(key, { url, at: this.now() } satisfies Kept);
    return url;
  }

  private async search(game: string): Promise<string | undefined> {
    let unfinished = false;
    for (const source of [this.microsoftStore, this.steam, this.wikipedia]) {
      try {
        const url = await source.call(this, game);
        if (url) return url;
      } catch (error) {
        // A source that's down shouldn't hide the others, but "nothing found" isn't
        // certain until it's back. A source that refuses this search outright is a miss.
        if (!(error instanceof LookupError) || error.isTemporary) unfinished = true;
      }
    }
    if (unfinished) throw new ArtworkUnavailable(`Couldn't finish searching for ${game}.`);
    return undefined;
  }

  // --- Sources ----------------------------------------------------------------------

  private async microsoftStore(game: string): Promise<string | undefined> {
    const results = await this.json(
      relayUrl(
        withQuery(MS_SEARCH_URL, {
          market: "GB",
          locale: "en-GB",
          query: normalise(game),
          mediaType: "games",
        }),
      ),
    );
    for (const [productId, title] of storeProducts(results)) {
      const match = matchStoreTitle(game, title);
      if (!match) continue;
      const body = (await this.json(
        withQuery(MS_PRODUCTS_URL, { bigIds: productId, market: "GB", languages: "en-GB" }),
      )) as RawProducts;
      const product = body.Products?.[0];
      if (!acceptableRelease(match, product?.MarketProperties?.[0]?.OriginalReleaseDate)) continue;
      const shot = product?.LocalizedProperties?.[0]?.Images?.find(
        (image) => image.ImagePurpose === "Screenshot",
      );
      if (shot?.Uri) return shot.Uri.startsWith("//") ? `https:${shot.Uri}` : shot.Uri;
    }
    return undefined;
  }

  private async steam(game: string): Promise<string | undefined> {
    const results = (await this.json(
      relayUrl(withQuery(STEAM_SEARCH_URL, { term: normalise(game), cc: "gb", l: "english" })),
    )) as { items?: { id: number; name: string }[] };
    for (const item of results.items ?? []) {
      const match = matchStoreTitle(game, item.name);
      if (!match) continue;
      const appId = String(item.id);
      const details = (await this.json(
        relayUrl(withQuery(STEAM_DETAILS_URL, { appids: appId, l: "english" })),
      )) as Record<string, { data?: RawSteamApp } | undefined>;
      const app = details[appId]?.data;
      if (!acceptableRelease(match, app?.release_date?.date)) continue;
      const shot = app?.screenshots?.[0]?.path_full;
      if (shot) return shot;
    }
    return undefined;
  }

  private async wikipedia(game: string): Promise<string | undefined> {
    const article = await this.wikipediaArticle(game);
    if (!article) return undefined;
    const media = (await this.json(
      `${WIKIPEDIA_MEDIA_URL}${encodeURIComponent(article.replace(/ /g, "_"))}`,
    )) as { items?: { type?: string; title?: string; srcset?: { src: string }[] }[] };
    const images = (media.items ?? []).filter((item) => item.type === "image");
    // Skip the first image (the cover). Game screenshots aren't freely licensed, so they
    // live on English Wikipedia itself; free photos of people and places live on Commons,
    // which this leaves out.
    for (const image of images.slice(1)) {
      const name = image.title ?? "";
      const src = image.srcset?.at(-1)?.src;
      if (!src || NOT_A_SCREENSHOT.test(name)) continue;
      if (/\.(jpe?g|png)$/i.test(name) && src.includes("/wikipedia/en/")) {
        return src.startsWith("//") ? `https:${src}` : src;
      }
    }
    return undefined;
  }

  private async wikipediaArticle(game: string): Promise<string | undefined> {
    const name = game.replace(SYMBOLS, "").trim();
    for (const candidate of [`${name} (video game)`, name]) {
      const body = (await this.json(
        withQuery(WIKIPEDIA_API_URL, {
          action: "query",
          titles: candidate,
          redirects: "1",
          prop: "pageprops",
          format: "json",
          origin: "*", // lets a website read the answer without signing in
        }),
      )) as RawWikipediaQuery;
      for (const page of Object.values(body.query?.pages ?? {})) {
        if (!("missing" in page) && !("disambiguation" in (page.pageprops ?? {}))) {
          return page.title;
        }
      }
    }
    return undefined;
  }

  // --- Plumbing ----------------------------------------------------------------------

  /** GET some JSON, waiting and trying once more if asked to slow down for a moment. */
  private async json(url: string): Promise<unknown> {
    let response = await this.fetcher(url);
    if (response.status === 429) {
      const wait = Number(response.headers.get("retry-after"));
      if (!response.headers.has("retry-after") || !(wait <= MAX_RETRY_AFTER_SECONDS)) {
        throw new LookupError(429);
      }
      await this.sleep(wait * 1000);
      response = await this.fetcher(url);
    }
    if (!response.ok) throw new LookupError(response.status);
    return response.json();
  }
}

function withQuery(url: string, query: Query): string {
  return `${url}?${new URLSearchParams(query)}`;
}

interface RawProducts {
  Products?: {
    MarketProperties?: { OriginalReleaseDate?: string }[];
    LocalizedProperties?: { Images?: { ImagePurpose?: string; Uri?: string }[] }[];
  }[];
}

interface RawSteamApp {
  release_date?: { date?: string };
  screenshots?: { path_full?: string }[];
}

interface RawWikipediaQuery {
  query?: { pages?: Record<string, { title: string; missing?: ""; pageprops?: object }> };
}

/** [ProductId, Title] pairs from a Microsoft Store search, in result order, however nested. */
export function* storeProducts(results: unknown): Generator<[string, string]> {
  if (Array.isArray(results)) {
    for (const value of results) yield* storeProducts(value);
  } else if (results && typeof results === "object") {
    const record = results as Record<string, unknown>;
    if (typeof record.ProductId === "string" && typeof record.Title === "string") {
      yield [record.ProductId, record.Title];
    }
    for (const value of Object.values(record)) yield* storeProducts(value);
  }
}
