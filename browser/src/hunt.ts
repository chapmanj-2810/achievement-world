/**
 * Your hunt: the games and achievements you're going for next, in the order you'll go for
 * them. Progress is never ticked off by hand: it's worked out from your Xbox data each
 * time, so it moves when you unlock things. Kept on this device for each Xbox account, like
 * your hall of fame, and it goes in your backups.
 */
import type { Store } from "./storage";
import { isProductId, type StoreGame, sameName } from "./storeGames";
import { type Achievement, cleanAchievement } from "./xbox/achievements";
import { isCompleted, type Title } from "./xbox/titles";

export const HUNT_KEY = "hunt:";
/** A new order, noted the moment you make it, like the hall of fame's (see noteHuntOrder). */
export const HUNT_ORDER_KEY = "hunt-order:";
export const HUNT_SIZE = 100; // a generous cap: nobody hunts 100 things at once

/**
 * A whole game: every achievement in it. It keeps the game's name and picture, so it can
 * show even if the game isn't in your history (yet): a game you've not played.
 */
export interface GameGoal {
  kind: "game";
  titleId: string;
  name: string;
  imageUrl: string | undefined; // as Xbox or the store gives it; see art() for showing it
  addedAt: string; // ISO date
  productId?: string; // its Microsoft Store ID, if it was found there (see storeGames.ts)
  generation?: "xbox360"; // an Xbox 360 game found there: its achievements are asked for differently
}

/** One achievement, in a game you've played. Keeps a copy of it, as it was when added. */
export interface AchievementGoal {
  kind: "achievement";
  titleId: string;
  titleName: string;
  achievement: Achievement;
  addedAt: string;
}

export type Goal = GameGoal | AchievementGoal;

/** "game/123" or "achievement/123/4": one goal, whatever else changes about it. */
export const goalKey = (goal: Goal) =>
  goal.kind === "game"
    ? gameGoalKey(goal.titleId)
    : achievementGoalKey(goal.titleId, goal.achievement.id);
export const gameGoalKey = (titleId: string) => `game/${titleId}`;
export const achievementGoalKey = (titleId: string, achievementId: string) =>
  `achievement/${titleId}/${achievementId}`;

export class HuntFullError extends Error {
  constructor() {
    super(`Your hunt is full (${HUNT_SIZE} goals). Remove one first.`);
  }
}

export function gameGoal(title: Title, now: number): GameGoal {
  return {
    kind: "game",
    titleId: title.titleId,
    name: title.name,
    imageUrl: title.imageUrl,
    addedAt: new Date(now).toISOString(),
  };
}

/** A game found on the Microsoft Store, maybe one you've not played. */
export function storeGameGoal(
  titleId: string,
  game: StoreGame,
  now: number,
  is360 = false,
): GameGoal {
  return {
    kind: "game",
    titleId,
    name: game.name,
    imageUrl: game.imageUrl,
    addedAt: new Date(now).toISOString(),
    productId: game.productId,
    ...(is360 ? { generation: "xbox360" as const } : {}),
  };
}

/**
 * A stand-in for a game that isn't in your history yet, so its achievements can be asked
 * for: an Xbox 360 one (playable on newer consoles) or a newer game.
 */
export function unplayedTitle(goal: GameGoal): Title {
  return {
    titleId: goal.titleId,
    name: goal.name,
    generation: goal.generation === "xbox360" ? "xbox360" : "modern",
    currentAchievements: 0,
    totalAchievements: 0,
    currentGamerscore: 0,
    totalGamerscore: 0,
    progressPercentage: 0,
    lastPlayed: undefined,
    imageUrl: goal.imageUrl,
    isMythic: false,
    devices: [],
  };
}

export function achievementGoal(
  title: Title,
  achievement: Achievement,
  now: number,
): AchievementGoal {
  return {
    kind: "achievement",
    titleId: title.titleId,
    titleName: title.name,
    achievement,
    addedAt: new Date(now).toISOString(),
  };
}

// --- Reading saved goals --------------------------------------------------------------

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
// Xbox title IDs are numbers; anything else (from a doctored file) is left out.
const isTitleId = (value: unknown): value is string =>
  typeof value === "string" && /^\d{1,12}$/.test(value);

function cleanGoal(value: unknown): Goal | undefined {
  const goal = value as Record<string, unknown> | null;
  if (!isTitleId(goal?.titleId)) return undefined;
  const added = text(goal.addedAt) ?? "";
  const addedAt = Number.isFinite(Date.parse(added)) ? added : new Date(0).toISOString();
  if (goal.kind === "game") {
    const name = text(goal.name);
    const imageUrl = text(goal.imageUrl);
    if (!name) return undefined;
    return {
      kind: "game",
      titleId: goal.titleId,
      name,
      imageUrl: imageUrl?.startsWith("http") ? imageUrl : undefined,
      addedAt,
      ...(isProductId(goal.productId) ? { productId: goal.productId } : {}),
      ...(goal.generation === "xbox360" ? { generation: "xbox360" as const } : {}),
    };
  }
  if (goal.kind === "achievement") {
    const titleName = text(goal.titleName);
    const achievement = cleanAchievement(goal.achievement);
    if (!titleName || !achievement) return undefined;
    return { kind: "achievement", titleId: goal.titleId, titleName, achievement, addedAt };
  }
  return undefined;
}

/** Goals from a saved copy or a backup: mangled ones and repeats left out, the rest kept. */
export function cleanGoals(value: unknown): Goal[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const goals: Goal[] = [];
  for (const item of value) {
    const goal = cleanGoal(item);
    if (!goal || seen.has(goalKey(goal))) continue;
    seen.add(goalKey(goal));
    goals.push(goal);
  }
  return goals.slice(0, HUNT_SIZE);
}

// --- Keeping them ----------------------------------------------------------------------

type Notes = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const browserNotes = (): Notes | undefined =>
  typeof localStorage === "undefined" ? undefined : localStorage;
const orderOf = (goals: readonly Goal[]) => JSON.stringify(goals.map(goalKey));

/**
 * Notes a new order at once, before it's saved. IndexedDB saves can take a while, and a
 * reload straight after (pulling down to refresh on a phone, say) cuts them off; this
 * browser storage is written at once, so the next look still finds the order.
 */
export function noteHuntOrder(
  xuid: string,
  goals: readonly Goal[],
  notes: Notes | undefined = browserNotes(),
): void {
  try {
    notes?.setItem(`${HUNT_ORDER_KEY}${xuid}`, orderOf(goals));
  } catch {
    // Storage full or switched off: the order is still being saved the usual way.
  }
}

export class Hunt {
  constructor(
    private readonly store: Store,
    private readonly xuid: string,
    private readonly notes: Notes | undefined = browserNotes(),
  ) {}

  private get key() {
    return `${HUNT_KEY}${this.xuid}`;
  }

  private get noteKey() {
    return `${HUNT_ORDER_KEY}${this.xuid}`;
  }

  async goals(): Promise<Goal[]> {
    return this.inNotedOrder(cleanGoals(await this.store.get<unknown>(this.key)));
  }

  /** If a noted order didn't get saved (see noteHuntOrder), puts the goals in it and saves. */
  private async inNotedOrder(goals: Goal[]): Promise<Goal[]> {
    let noted: unknown;
    try {
      noted = JSON.parse(this.notes?.getItem(this.noteKey) ?? "null");
    } catch {
      noted = null;
    }
    if (!Array.isArray(noted)) return goals;
    const place = new Map(noted.map((key, i) => [key, i]));
    const rank = (g: Goal) => place.get(goalKey(g)) ?? noted.length; // new: at the end
    const ordered = goals
      .map((goal, i) => ({ goal, i }))
      .sort((a, b) => rank(a.goal) - rank(b.goal) || a.i - b.i)
      .map(({ goal }) => goal);
    if (orderOf(ordered) !== orderOf(goals)) await this.store.set(this.key, ordered);
    this.forgetNote(ordered);
    return ordered;
  }

  /** Once an order is saved, its note isn't needed (unless a newer one has been noted since). */
  private forgetNote(saved: readonly Goal[]) {
    try {
      if (this.notes?.getItem(this.noteKey) === orderOf(saved)) this.notes.removeItem(this.noteKey);
    } catch {
      // Nothing to forget.
    }
  }

  /** Adds a goal at the end. Adding one that's already in changes nothing. */
  async add(goal: Goal): Promise<Goal[]> {
    const goals = await this.goals();
    if (goals.some((g) => goalKey(g) === goalKey(goal))) return goals;
    if (goals.length >= HUNT_SIZE) throw new HuntFullError();
    const updated = [...goals, goal];
    await this.store.set(this.key, updated);
    return updated;
  }

  async remove(key: string): Promise<Goal[]> {
    const updated = (await this.goals()).filter((g) => goalKey(g) !== key);
    await this.store.set(this.key, updated);
    return updated;
  }

  /** Moves a goal to another place in the whole list (0 is first), shuffling the others along. */
  async move(key: string, to: number): Promise<Goal[]> {
    const goals = await this.goals();
    const updated = moved(goals, key, to);
    if (updated !== goals) await this.store.set(this.key, updated);
    this.forgetNote(updated);
    return updated;
  }

  /** Adds goals from a backup after the ones already here, skipping any already in. */
  async restore(from: readonly Goal[]): Promise<{ goals: Goal[]; added: number; left: number }> {
    const goals = await this.goals();
    const have = new Set(goals.map(goalKey));
    let added = 0;
    let left = 0;
    for (const goal of from) {
      if (have.has(goalKey(goal))) continue;
      if (goals.length >= HUNT_SIZE) left++;
      else {
        goals.push(goal);
        have.add(goalKey(goal));
        added++;
      }
    }
    if (added) await this.store.set(this.key, goals);
    return { goals, added, left };
  }
}

/** The list with one goal moved to place `to`; the same list if it isn't there. */
export function moved(goals: readonly Goal[], key: string, to: number): Goal[] {
  const from = goals.findIndex((g) => goalKey(g) === key);
  if (from < 0) return goals as Goal[];
  const updated = [...goals];
  const [goal] = updated.splice(from, 1) as [Goal];
  updated.splice(Math.max(0, Math.min(to, updated.length)), 0, goal);
  return updated;
}

// --- Progress ------------------------------------------------------------------------

/** Where a goal's got to, from your latest Xbox data. */
export type GoalProgress =
  | {
      kind: "game";
      goal: GameGoal;
      key: string;
      title: Title | undefined; // undefined: not in your history, so not started
      done: boolean;
    }
  | {
      kind: "achievement";
      goal: AchievementGoal;
      key: string;
      title: Title | undefined;
      achievement: Achievement; // the latest copy, if it's loaded; else the one kept
      done: boolean;
    };

/**
 * Finds a goal's game in your history. A game added from the Store is looked for by name too:
 * the Store may only have one version of it (the PC one, say), with its own title ID, and you
 * might play another.
 */
export function titleFinder(titles: readonly Title[]): (goal: Goal) => Title | undefined {
  const byId = new Map(titles.map((t) => [t.titleId, t]));
  const byName = new Map(titles.map((t) => [sameName(t.name), t]));
  return (goal) =>
    byId.get(goal.titleId) ??
    (goal.kind === "game" && goal.productId ? byName.get(sameName(goal.name)) : undefined);
}

/**
 * Each goal's progress. `achievements` holds games' latest achievement lists, where loaded:
 * until one is, an achievement goal counts as done only if its whole game is.
 */
export function progressOf(
  goals: readonly Goal[],
  titles: readonly Title[],
  achievements: ReadonlyMap<string, readonly Achievement[]>,
): GoalProgress[] {
  const find = titleFinder(titles);
  return goals.map((goal) => {
    const title = find(goal);
    const key = goalKey(goal);
    if (goal.kind === "game")
      return { kind: "game", goal, key, title, done: title !== undefined && isCompleted(title) };
    const latest = achievements.get(goal.titleId)?.find((a) => a.id === goal.achievement.id);
    const achievement = latest ?? goal.achievement;
    const done = achievement.isUnlocked || (title !== undefined && isCompleted(title));
    return { kind: "achievement", goal, key, title, achievement, done };
  });
}

/**
 * The whole-list place to move a goal to, so it lands at place `to` among the goals still
 * being hunted (finished ones keep their places, out of the way).
 */
export function placeAmong(
  goals: readonly Goal[],
  active: readonly string[],
  to: number,
): number | undefined {
  const target = active[to];
  if (target === undefined) return undefined;
  return goals.findIndex((g) => goalKey(g) === target);
}

// --- Checkpoints -----------------------------------------------------------------------

/** Points along a game's trail, as percentages of its gamerscore. */
export const CHECKPOINTS = [25, 50, 75] as const;

export interface Checkpoints {
  passed: number; // how many you've passed
  next: { percent: number; gamerscore: number } | undefined; // the next one, and how far off
}

/** Which checkpoints you've passed in a game, and how much gamerscore the next one is away. */
export function checkpointsOf(earned: number, total: number): Checkpoints {
  if (total <= 0) return { passed: 0, next: undefined };
  const at = CHECKPOINTS.map((percent) => ({
    percent,
    gamerscore: Math.ceil((total * percent) / 100) - earned,
  }));
  const ahead = at.filter((c) => c.gamerscore > 0);
  return { passed: at.length - ahead.length, next: ahead[0] };
}
