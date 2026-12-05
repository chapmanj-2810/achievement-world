/**
 * A backup file of your settings, hall of fame and achievement tags. They're kept only on each device, so a
 * backup keeps them safe if the browser's data is cleared, and moves them to another device.
 * The retired Python app wrote the same file (its `export-backup` command), to move across.
 */
import type { GameAchievement } from "./profile";
import { cleanSettings, type Settings } from "./settings";
import { cleanTags, type Tags } from "./tags";
import type { Achievement } from "./xbox/achievements";

export const BACKUP_FORMAT = "achievement-world-backup";
export const BACKUP_VERSION = 1;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string; // ISO date
  xuid: string; // whose hall of fame it is
  gamertag: string;
  settings: Settings;
  hallOfFame: GameAchievement[];
  /** Added later, without a new version: older backups have none, and older versions of the
   * app ignore them. */
  tags: Tags;
}

/** Something wrong with a backup file, said plainly. */
export class BackupError extends Error {}

export const NOT_A_BACKUP = "That isn't an Achievement World backup file.";

export function makeBackup(
  xuid: string,
  gamertag: string,
  settings: Settings,
  hallOfFame: GameAchievement[],
  tags: Tags,
  now: number,
): Backup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    xuid,
    gamertag,
    settings,
    hallOfFame,
    tags,
  };
}

export function backupFileName(gamertag: string, now: number): string {
  const safe = gamertag.replace(/[^\p{L}\p{N}]/gu, "-").replace(/^-+|-+$/g, "") || "xbox";
  return `achievement-world-backup-${safe}-${new Date(now).toISOString().slice(0, 10)}.json`;
}

/**
 * Reads a backup file. Anything unexpected in it is cleaned up or left out rather than
 * trusted: `skipped` counts hall of fame entries that couldn't be read.
 */
export function readBackup(text: string): { backup: Backup; skipped: number } {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new BackupError(NOT_A_BACKUP);
  }
  if (data?.format !== BACKUP_FORMAT || typeof data.xuid !== "string" || !data.xuid)
    throw new BackupError(NOT_A_BACKUP);
  if (typeof data.version !== "number" || data.version > BACKUP_VERSION)
    throw new BackupError(
      "This backup is from a newer version of Achievement World. Reload the page and try again.",
    );
  const given = Array.isArray(data.hallOfFame) ? data.hallOfFame : [];
  const hallOfFame = given.flatMap((value) => toEntry(value) ?? []);
  return {
    backup: {
      format: BACKUP_FORMAT,
      version: data.version,
      exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
      xuid: data.xuid,
      gamertag: typeof data.gamertag === "string" ? data.gamertag : "",
      settings: cleanSettings(data.settings),
      hallOfFame,
      tags: cleanTags(data.tags),
    },
    skipped: given.length - hallOfFame.length,
  };
}

const text = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);

function toEntry(value: unknown): GameAchievement | undefined {
  const entry = value as { titleId?: unknown; titleName?: unknown; achievement?: unknown } | null;
  const a = entry?.achievement as Record<string, unknown> | null | undefined;
  if (
    typeof entry?.titleId !== "string" ||
    typeof entry.titleName !== "string" ||
    typeof a?.id !== "string" ||
    typeof a.name !== "string"
  )
    return undefined;
  const unlockedAt = text(a.unlockedAt);
  const percent = a.unlockedByPercent;
  const iconUrl = text(a.iconUrl);
  const achievement: Achievement = {
    id: a.id,
    name: a.name,
    description: text(a.description),
    gamerscore: typeof a.gamerscore === "number" && a.gamerscore >= 0 ? a.gamerscore : 0,
    isUnlocked: true, // only unlocked achievements go in
    unlockedAt: Number.isFinite(Date.parse(unlockedAt)) ? unlockedAt : undefined,
    isSecret: a.isSecret === true,
    iconUrl: iconUrl.startsWith("https://") ? iconUrl : undefined,
    unlockedByPercent:
      typeof percent === "number" && Number.isFinite(percent) ? percent : undefined,
  };
  return { titleId: entry.titleId, titleName: entry.titleName, achievement };
}
