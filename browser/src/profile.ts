/** The profile page: your stats, your rarest achievements, and your hall of fame. */
import type { Store } from "./storage";
import type { Achievement } from "./xbox/achievements";
import type { Profile } from "./xbox/api";
import { isCompleted, type Title } from "./xbox/titles";

// --- Stats --------------------------------------------------------------------------

export interface ProfileStats {
  gamerscore: number;
  gamesPlayed: number;
  gamesCompleted: number;
  mythics: number;
  achievementsUnlocked: number;
}

export function profileStats(profile: Profile, titles: readonly Title[]): ProfileStats {
  return {
    gamerscore: profile.gamerscore,
    gamesPlayed: titles.length,
    gamesCompleted: titles.filter(isCompleted).length,
    mythics: titles.filter((t) => t.isMythic).length,
    achievementsUnlocked: titles.reduce((sum, t) => sum + t.currentAchievements, 0),
  };
}

/** Games with something unlocked: the only ones worth asking Xbox about. */
export const hasUnlocks = (title: Title) =>
  title.currentAchievements > 0 || title.currentGamerscore > 0;

// --- Rarest achievements ---------------------------------------------------------------

export const SHOWCASE_SIZE = 24; // one scrollable row
export const SHOWCASE_PER_GAME = 2; // so one huge game (Minecraft) can't fill the row

/** An achievement and the game it's from. */
export interface GameAchievement {
  titleId: string;
  titleName: string;
  achievement: Achievement;
}

/** Your rarest unlocked achievements across every game, at most two per game. */
export function rarest(
  games: readonly { title: Title; unlocked: readonly Achievement[] }[],
): GameAchievement[] {
  const all = games.flatMap(({ title, unlocked }) =>
    unlocked
      .filter((a) => a.isUnlocked && a.unlockedByPercent !== undefined)
      .map((achievement) => ({ titleId: title.titleId, titleName: title.name, achievement })),
  );
  all.sort(
    (a, b) =>
      (a.achievement.unlockedByPercent ?? 0) - (b.achievement.unlockedByPercent ?? 0) ||
      a.titleName.localeCompare(b.titleName, "en-GB"),
  );
  const perGame = new Map<string, number>();
  const shown: GameAchievement[] = [];
  for (const entry of all) {
    const count = perGame.get(entry.titleId) ?? 0;
    if (count >= SHOWCASE_PER_GAME) continue;
    perGame.set(entry.titleId, count + 1);
    shown.push(entry);
    if (shown.length === SHOWCASE_SIZE) break;
  }
  return shown;
}

export const unlockTime = (entry: GameAchievement) =>
  Date.parse(entry.achievement.unlockedAt ?? "");

/**
 * Your latest unlocks across every game, newest first. Ones Xbox has no date for (Xbox 360
 * unlocks made offline) are left out, as there's no telling how recent they are.
 */
export function recent(
  games: readonly { title: Title; unlocked: readonly Achievement[] }[],
): GameAchievement[] {
  const all = games.flatMap(({ title, unlocked }) =>
    unlocked
      .filter((a) => a.isUnlocked && a.unlockedAt !== undefined)
      .map((achievement) => ({ titleId: title.titleId, titleName: title.name, achievement })),
  );
  all.sort((a, b) => unlockTime(b) - unlockTime(a) || a.titleName.localeCompare(b.titleName));
  return all.slice(0, SHOWCASE_SIZE);
}

/** Unlocked achievements for the hall of fame picker: rarest first, those without rarity last. */
export function rarestFirst(achievements: readonly Achievement[]): Achievement[] {
  return achievements
    .filter((a) => a.isUnlocked)
    .sort((a, b) => {
      if (a.unlockedByPercent === undefined || b.unlockedByPercent === undefined)
        return (
          Number(a.unlockedByPercent === undefined) - Number(b.unlockedByPercent === undefined)
        );
      return a.unlockedByPercent - b.unlockedByPercent;
    });
}

// --- Hall of fame ------------------------------------------------------------------------

export const HALL_OF_FAME_KEY = "hall-of-fame:";
export const HALL_OF_FAME_SLOTS = 50; // a generous cap; the row scrolls

export class HallOfFameFullError extends Error {
  constructor() {
    super(`Your hall of fame is full (${HALL_OF_FAME_SLOTS} achievements). Remove one first.`);
  }
}

const sameEntry = (titleId: string, achievementId: string) => (entry: GameAchievement) =>
  entry.titleId === titleId && entry.achievement.id === achievementId;

// A new order, noted the moment you make it. IndexedDB saves can take a while (on an iPhone,
// especially while the profile is saving games too), and a reload cuts them off; this
// browser storage is written at once, so a reload straight after still finds the order.
export const HALL_OF_FAME_ORDER_KEY = "hall-of-fame-order:";
type Notes = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const browserNotes = (): Notes | undefined =>
  typeof localStorage === "undefined" ? undefined : localStorage;
const orderOf = (entries: readonly GameAchievement[]) =>
  JSON.stringify(entries.map((e) => [e.titleId, e.achievement.id]));

/** Notes a new order at once, before it's saved (see HALL_OF_FAME_ORDER_KEY). */
export function noteOrder(
  xuid: string,
  entries: readonly GameAchievement[],
  notes: Notes | undefined = browserNotes(),
): void {
  try {
    notes?.setItem(`${HALL_OF_FAME_ORDER_KEY}${xuid}`, orderOf(entries));
  } catch {
    // Storage full or switched off: the order is still being saved the usual way.
  }
}

/**
 * The achievements you're proudest of, kept on this device for each Xbox account. Each
 * keeps a copy of the achievement, so the profile shows them without asking Xbox.
 * It isn't forgotten when you sign out, like your settings: it's yours, not Xbox's.
 */
export class HallOfFame {
  constructor(
    private readonly store: Store,
    private readonly xuid: string,
    private readonly notes: Notes | undefined = browserNotes(),
  ) {}

  private get key() {
    return `${HALL_OF_FAME_KEY}${this.xuid}`;
  }

  private get noteKey() {
    return `${HALL_OF_FAME_ORDER_KEY}${this.xuid}`;
  }

  async entries(): Promise<GameAchievement[]> {
    const saved = await this.store.get<unknown>(this.key);
    // Skip anything mangled rather than losing the whole hall of fame.
    const entries = Array.isArray(saved) ? saved.filter(isEntry).slice(0, HALL_OF_FAME_SLOTS) : [];
    return this.inNotedOrder(entries);
  }

  /** If a noted order didn't get saved (see noteOrder), puts the entries in it and saves. */
  private async inNotedOrder(entries: GameAchievement[]): Promise<GameAchievement[]> {
    let noted: unknown;
    try {
      noted = JSON.parse(this.notes?.getItem(this.noteKey) ?? "null");
    } catch {
      noted = null;
    }
    if (!Array.isArray(noted)) return entries;
    const place = new Map(noted.map((id, i) => [JSON.stringify(id), i]));
    const rank = (e: GameAchievement) =>
      place.get(JSON.stringify([e.titleId, e.achievement.id])) ?? noted.length; // new: at the end
    const ordered = entries
      .map((entry, i) => ({ entry, i }))
      .sort((a, b) => rank(a.entry) - rank(b.entry) || a.i - b.i)
      .map(({ entry }) => entry);
    if (orderOf(ordered) !== orderOf(entries)) await this.store.set(this.key, ordered);
    this.forgetNote(ordered);
    return ordered;
  }

  /** Once an order is saved, its note isn't needed (unless a newer one has been noted since). */
  private forgetNote(saved: readonly GameAchievement[]) {
    try {
      if (this.notes?.getItem(this.noteKey) === orderOf(saved)) this.notes.removeItem(this.noteKey);
    } catch {
      // Nothing to forget.
    }
  }

  /** Adds an unlocked achievement at the end. Adding one that's already in changes nothing. */
  async add(title: Title, achievement: Achievement): Promise<GameAchievement[]> {
    if (!achievement.isUnlocked) throw new Error("Only unlocked achievements can be added.");
    const entries = await this.entries();
    if (entries.some(sameEntry(title.titleId, achievement.id))) return entries;
    if (entries.length >= HALL_OF_FAME_SLOTS) throw new HallOfFameFullError();
    const updated = [...entries, { titleId: title.titleId, titleName: title.name, achievement }];
    await this.store.set(this.key, updated);
    return updated;
  }

  /**
   * Adds entries from a backup after the ones already here, skipping any already in.
   * `left` counts those that didn't fit once it was full.
   */
  async restore(
    from: readonly GameAchievement[],
  ): Promise<{ entries: GameAchievement[]; added: number; left: number }> {
    const entries = await this.entries();
    let added = 0;
    let left = 0;
    for (const entry of from) {
      if (entries.some(sameEntry(entry.titleId, entry.achievement.id))) continue;
      if (entries.length >= HALL_OF_FAME_SLOTS) left++;
      else {
        entries.push(entry);
        added++;
      }
    }
    if (added) await this.store.set(this.key, entries);
    return { entries, added, left };
  }

  /** Moves an entry to another place (0 is first), shuffling the others along. */
  async move(titleId: string, achievementId: string, to: number): Promise<GameAchievement[]> {
    const entries = await this.entries();
    const from = entries.findIndex(sameEntry(titleId, achievementId));
    if (from < 0) return entries;
    const [entry] = entries.splice(from, 1) as [GameAchievement];
    entries.splice(Math.max(0, Math.min(to, entries.length)), 0, entry);
    await this.store.set(this.key, entries);
    this.forgetNote(entries);
    return entries;
  }

  async remove(titleId: string, achievementId: string): Promise<GameAchievement[]> {
    const updated = (await this.entries()).filter((e) => !sameEntry(titleId, achievementId)(e));
    await this.store.set(this.key, updated);
    return updated;
  }
}

function isEntry(value: unknown): value is GameAchievement {
  const entry = value as GameAchievement | null;
  return (
    typeof entry?.titleId === "string" &&
    typeof entry.titleName === "string" &&
    typeof entry.achievement?.id === "string" &&
    typeof entry.achievement.name === "string"
  );
}
