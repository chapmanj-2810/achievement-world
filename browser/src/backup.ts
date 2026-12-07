/**
 * A backup file of your settings, hall of fame, achievement tags, hunt and its journal. They're kept only on each device, so a
 * backup keeps them safe if the browser's data is cleared, and moves them to another device.
 * The retired Python app wrote the same file (its `export-backup` command), to move across.
 */
import { cleanGoals, type Goal } from "./hunt";
import { cleanJournal, type JournalEntry } from "./journal";
import type { GameAchievement } from "./profile";
import { cleanSettings, type Settings } from "./settings";
import { cleanTags, type Tags } from "./tags";
import { cleanAchievement } from "./xbox/achievements";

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
  /** Added later, the same way. */
  hunt: Goal[];
  /** Added later, the same way. */
  journal: JournalEntry[];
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
  hunt: Goal[],
  journal: JournalEntry[],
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
    hunt,
    journal,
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
      hunt: cleanGoals(data.hunt),
      journal: cleanJournal(data.journal),
    },
    skipped: given.length - hallOfFame.length,
  };
}

function toEntry(value: unknown): GameAchievement | undefined {
  const entry = value as { titleId?: unknown; titleName?: unknown; achievement?: unknown } | null;
  const achievement = cleanAchievement(entry?.achievement);
  if (typeof entry?.titleId !== "string" || typeof entry.titleName !== "string" || !achievement)
    return undefined;
  // Only unlocked achievements go in.
  return {
    titleId: entry.titleId,
    titleName: entry.titleName,
    achievement: { ...achievement, isUnlocked: true },
  };
}
