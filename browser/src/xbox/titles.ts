/** Your games, from Xbox's title history (titlehub), normalised across Xbox 360 and newer. */

export type Generation = "xbox360" | "modern";

/** The newest hardware a game can be played on, from Xbox's own device list. */
export type PlayOn = "series" | "xbox360" | "pc" | "unknown";

export interface Title {
  titleId: string;
  name: string;
  generation: Generation;
  currentAchievements: number;
  totalAchievements: number;
  currentGamerscore: number;
  totalGamerscore: number;
  progressPercentage: number;
  lastPlayed: string | undefined; // ISO date
  imageUrl: string | undefined; // as Xbox gives it; see art() for showing it
  // Mythic = every base-game achievement unlocked; DLC doesn't count. Xbox works it out.
  isMythic: boolean;
  devices: string[];
}

export const TITLE_HISTORY_URL =
  "https://titlehub.xboxlive.com/users/xuid({xuid})/titles/titlehistory/decoration/achievement,productid";

const SOURCE_VERSION_360 = 1;
const STORE_IMAGE_HOST = "store-images.s-microsoft.com";
export const TILE_ART_WIDTH = 480; // px: tiles are about 240px wide, so sharp on high-DPI screens

interface RawTitle {
  titleId: string;
  name: string;
  displayImage?: string | null;
  // Top-level `devices` only covers the title's main store product (e.g. MCC's PC listing),
  // so the devices of every product are merged in (MCC's Xbox listing).
  devices?: string[] | null;
  productIdsWithDeviceTypes?: { devices?: string[] | null }[] | null;
  achievement?: {
    currentAchievements?: number;
    totalAchievements?: number;
    currentGamerscore?: number;
    totalGamerscore?: number;
    progressPercentage?: number;
    sourceVersion?: number;
    isMythic?: boolean;
  } | null;
  titleHistory?: { lastTimePlayed?: string | null } | null;
}

/**
 * Games from a title history response, most recently played first.
 *
 * Leaves out titles with nothing to earn: apps like Halo Waypoint (which Xbox still labels
 * a "Game") and the odd PC or mobile game without achievements. Modern titles often report
 * totalAchievements as 0, so gamerscore is the reliable signal.
 */
export function parseTitleHistory(body: unknown): Title[] {
  const titles = (body as { titles?: RawTitle[] }).titles ?? [];
  return titles
    .filter(
      (t) =>
        (t.achievement?.totalGamerscore ?? 0) > 0 || (t.achievement?.totalAchievements ?? 0) > 0,
    )
    .map(toTitle);
}

function toTitle(raw: RawTitle): Title {
  const a = raw.achievement ?? {};
  const is360 = a.sourceVersion === SOURCE_VERSION_360;
  const devices = [
    ...(raw.devices ?? []),
    ...(raw.productIdsWithDeviceTypes ?? []).flatMap((p) => p.devices ?? []),
  ];
  return {
    titleId: raw.titleId,
    name: raw.name,
    generation: is360 ? "xbox360" : "modern",
    currentAchievements: a.currentAchievements ?? 0,
    totalAchievements: a.totalAchievements ?? 0,
    currentGamerscore: a.currentGamerscore ?? 0,
    totalGamerscore: a.totalGamerscore ?? 0,
    progressPercentage: a.progressPercentage ?? 0,
    lastPlayed: raw.titleHistory?.lastTimePlayed ?? undefined,
    imageUrl:
      raw.displayImage || (is360 ? legacyMarketplaceImage(raw.titleId, "boxartlg.jpg") : undefined),
    isMythic: a.isMythic ?? false,
    devices: [...new Set(devices)],
  };
}

/**
 * An image from the old Xbox 360 Marketplace: "boxartlg.jpg" (219x300) or "background.jpg"
 * (1280x720). It still has art for every 360 game, matched by title ID, but only over plain
 * http, so the site shows it through the relay.
 */
export function legacyMarketplaceImage(titleId: string, file: string): string {
  const hex = Number(titleId).toString(16).padStart(8, "0");
  return `http://download.xbox.com/content/images/66acd000-77fe-1000-9115-d802${hex}/1033/${file}`;
}

/**
 * The address to show an Xbox image from. Xbox hands out plain http addresses, which a secure
 * site can't show, so:
 * - Microsoft Store art moves to https, and is asked for at `width` pixels (unsized, it's the
 *   full original, often several megabytes);
 * - Xbox's image server has a secure twin, images-eds-ssl;
 * - Xbox 360 Marketplace art (http only) comes through the relay.
 */
export function art(url: string | undefined, width: number): string | undefined {
  if (!url) return undefined;
  const parsed = new URL(url);
  if (parsed.host === "download.xbox.com") return `/relay/${parsed.host}${parsed.pathname}`;
  parsed.protocol = "https:";
  if (parsed.host === "images-eds.xboxlive.com") parsed.host = "images-eds-ssl.xboxlive.com";
  if (parsed.host === STORE_IMAGE_HOST && !parsed.search) parsed.search = `?w=${width}`;
  return parsed.toString();
}

export function playOn(title: Pick<Title, "devices">): PlayOn {
  // Xbox One games also run on Series X|S, so either counts as "plays on Series".
  const { devices } = title;
  if (devices.includes("XboxSeries") || devices.includes("XboxOne")) return "series";
  if (devices.includes("Xbox360")) return "xbox360";
  return devices.length ? "pc" : "unknown";
}

export function isCompleted(title: Title): boolean {
  return title.totalGamerscore > 0 && title.currentGamerscore >= title.totalGamerscore;
}
