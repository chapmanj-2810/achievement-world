/** A game's achievements and store details, normalised across Xbox 360 and newer. */

export interface Achievement {
  id: string;
  name: string;
  description: string;
  gamerscore: number;
  isUnlocked: boolean;
  unlockedAt: string | undefined; // ISO date; none while locked, or if Xbox doesn't know when
  isSecret: boolean;
  iconUrl: string | undefined;
  unlockedByPercent: number | undefined; // the share of the game's players who unlocked it
}

/** Store details for a game page. Either may be missing (e.g. delisted Xbox 360 games). */
export interface TitleDetails {
  description: string | undefined;
  screenshotUrl: string | undefined;
}

export const ACHIEVEMENTS_URL = "https://achievements.xboxlive.com/users/xuid({xuid})/achievements";
export const TITLE_ACHIEVEMENTS_URL =
  "https://achievements.xboxlive.com/users/xuid({xuid})/titleachievements";
export const TITLE_DETAILS_URL =
  "https://titlehub.xboxlive.com/users/xuid({xuid})/titles/titleid({titleId})/decoration/detail,image";
export const PAGE_SIZE = 1000;
// Achievement contract versions that include rarity. Same fields as older versions otherwise.
export const MODERN_CONTRACT = "4";
export const LEGACY_CONTRACT = "3";
// Xbox reports placeholder dates (e.g. 1753-01-01) for offline 360 unlocks; anything before
// the Xbox 360 launched means "unlocked, time unknown".
const EARLIEST_REAL_UNLOCK = Date.parse("2005-11-01T00:00:00Z");
const LEGACY_ICON_URL = "https://image-ssl.xboxlive.com/global/t.{titleId}/ach/0/{imageId}";

// --- Rarity -----------------------------------------------------------------

export type Rarity = "common" | "rare" | "ultra-rare";
/** Xbox's own cut-off. Ultra rare (under 1%) is ours. */
export const RARE_BELOW_PERCENT = 10;
export const ULTRA_RARE_BELOW_PERCENT = 1;
export const RARITY_LABELS: Record<Rarity, string> = {
  common: "Common",
  rare: "Rare",
  "ultra-rare": "Ultra rare",
};

export function rarity(achievement: Achievement): Rarity | undefined {
  const percent = achievement.unlockedByPercent;
  if (percent === undefined) return undefined;
  if (percent < ULTRA_RARE_BELOW_PERCENT) return "ultra-rare";
  return percent < RARE_BELOW_PERCENT ? "rare" : "common";
}

/** "41.4%", or two decimals under 1% so ultra rare ones don't all read "0.3%". */
export function formatPercent(value: number): string {
  if (value < 0.01) return "under 0.01%";
  return value >= 1 ? `${value.toFixed(1)}%` : `${value.toFixed(2)}%`;
}

// --- Saved copies ---------------------------------------------------------------

const text = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);

/**
 * A copy of an achievement read back from this device or a backup file, cleaned up rather
 * than trusted. Undefined if it hasn't even an ID and a name.
 */
export function cleanAchievement(value: unknown): Achievement | undefined {
  const a = value as Record<string, unknown> | null | undefined;
  if (typeof a?.id !== "string" || typeof a.name !== "string") return undefined;
  const unlockedAt = text(a.unlockedAt);
  const percent = a.unlockedByPercent;
  const iconUrl = text(a.iconUrl);
  return {
    id: a.id,
    name: a.name,
    description: text(a.description),
    gamerscore: typeof a.gamerscore === "number" && a.gamerscore >= 0 ? a.gamerscore : 0,
    isUnlocked: a.isUnlocked === true,
    unlockedAt: Number.isFinite(Date.parse(unlockedAt)) ? unlockedAt : undefined,
    isSecret: a.isSecret === true,
    iconUrl: iconUrl.startsWith("https://") ? iconUrl : undefined,
    unlockedByPercent:
      typeof percent === "number" && Number.isFinite(percent) ? percent : undefined,
  };
}

// --- Parsing ------------------------------------------------------------------

export interface RawModern {
  id: string;
  name: string;
  description?: string;
  lockedDescription?: string;
  progressState: string;
  progression?: { timeUnlocked?: string | null };
  rewards?: { type: string; value: string }[] | null;
  mediaAssets?: { type: string; url: string }[] | null;
  isSecret?: boolean;
  rarity?: { currentPercentage?: number | null } | null;
}

export interface RawLegacy {
  id: number;
  titleId: number;
  name: string;
  description?: string;
  lockedDescription?: string;
  gamerscore?: number;
  isSecret?: boolean;
  imageId?: number | null;
  timeUnlocked?: string | null;
  rarity?: { currentPercentage?: number | null } | null;
}

/**
 * The "how to unlock" text while locked, the "you did it" text once unlocked. Secrets always
 * get the real description: their locked text, if any, is just a placeholder ("This is a
 * secret achievement"), and the page decides whether to show it.
 */
function shownDescription(raw: RawModern | RawLegacy, unlocked: boolean): string {
  if (unlocked || raw.isSecret) return raw.description || raw.lockedDescription || "";
  return raw.lockedDescription || raw.description || "";
}

function realUnlockTime(value: string | null | undefined): string | undefined {
  return value && Date.parse(value) >= EARLIEST_REAL_UNLOCK ? value : undefined;
}

function percent(raw: { rarity?: { currentPercentage?: number | null } | null }) {
  return raw.rarity?.currentPercentage ?? undefined;
}

export function fromModern(raw: RawModern): Achievement {
  const unlocked = raw.progressState === "Achieved";
  return {
    id: raw.id,
    name: raw.name,
    description: shownDescription(raw, unlocked),
    gamerscore: (raw.rewards ?? [])
      .filter((r) => r.type === "Gamerscore")
      .reduce((sum, r) => sum + Number(r.value), 0),
    isUnlocked: unlocked,
    unlockedAt: unlocked ? realUnlockTime(raw.progression?.timeUnlocked) : undefined,
    isSecret: raw.isSecret ?? false,
    iconUrl: raw.mediaAssets?.find((m) => m.type === "Icon")?.url,
    unlockedByPercent: percent(raw),
  };
}

/**
 * An Xbox 360 achievement. Its game's full list (/titleachievements) never marks any
 * unlocked; `unlocked` is the same achievement from the list of unlocked ones, if it's there.
 */
export function fromLegacy(raw: RawLegacy, unlocked: RawLegacy | undefined): Achievement {
  return {
    id: String(raw.id),
    name: raw.name,
    description: shownDescription(raw, unlocked !== undefined),
    gamerscore: raw.gamerscore ?? 0,
    isUnlocked: unlocked !== undefined,
    unlockedAt: realUnlockTime(unlocked?.timeUnlocked),
    isSecret: raw.isSecret ?? false,
    iconUrl:
      raw.imageId != null
        ? LEGACY_ICON_URL.replace("{titleId}", raw.titleId.toString(16)).replace(
            "{imageId}",
            raw.imageId.toString(16),
          )
        : undefined,
    unlockedByPercent: percent(raw),
  };
}

/** Unlocked first (most recent first, unknown dates last), then locked in game order. */
export function sortForDisplay(achievements: readonly Achievement[]): Achievement[] {
  const time = (a: Achievement) => (a.unlockedAt ? Date.parse(a.unlockedAt) : -Infinity);
  const unlocked = achievements.filter((a) => a.isUnlocked).sort((a, b) => time(b) - time(a));
  return [...unlocked, ...achievements.filter((a) => !a.isUnlocked)];
}

// --- Store details ------------------------------------------------------------

const MIN_DESCRIPTION_WORDS = 5;
const MAX_DESCRIPTION_CHARS = 400;
// Boilerplate that old Games on Demand listings put at the start of their descriptions.
const DESCRIPTION_NOISE =
  /The Games on Demand version supports[^.]*\.\s*|Download the manual for this game[^.]*\.\s*|Some multi-?player functionalit(?:y|ies) may no longer be supported\.\s*/gi;

interface RawDetails {
  titles?: {
    name?: string;
    detail?: { description?: string | null; shortDescription?: string | null } | null;
    images?: { type: string; url: string }[] | null;
  }[];
}

export function parseTitleDetails(body: unknown): TitleDetails {
  const title = (body as RawDetails).titles?.[0];
  if (!title) return { description: undefined, screenshotUrl: undefined };
  return {
    description: describe(title.name ?? "", title.detail ?? {}),
    screenshotUrl: title.images?.find((i) => i.type === "Screenshot")?.url,
  };
}

/**
 * The short blurb, else the full description, skipping placeholder text. Some old listings
 * use the game's name or the publisher ("Microsoft Game Studios") as their description;
 * showing nothing is better than that.
 */
function describe(
  name: string,
  detail: { description?: string | null; shortDescription?: string | null },
): string | undefined {
  for (const text of [detail.shortDescription, detail.description]) {
    const short = brief(text);
    if (
      short &&
      short.split(/\s+/).length >= MIN_DESCRIPTION_WORDS &&
      short.toLocaleLowerCase() !== name.toLocaleLowerCase()
    ) {
      return short;
    }
  }
  return undefined;
}

/** First paragraph, minus store boilerplate, cut at a sentence end if it's long. */
function brief(text: string | null | undefined): string | undefined {
  if (!text) return undefined;
  let paragraph = (text.replace(DESCRIPTION_NOISE, "").trim().split("\n")[0] ?? "").trim();
  if (paragraph.length > MAX_DESCRIPTION_CHARS) {
    const cut = paragraph.lastIndexOf(". ", MAX_DESCRIPTION_CHARS - 2);
    paragraph =
      cut > 0 ? paragraph.slice(0, cut + 1) : `${paragraph.slice(0, MAX_DESCRIPTION_CHARS)}…`;
  }
  return paragraph || undefined;
}
