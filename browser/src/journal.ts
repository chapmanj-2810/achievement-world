/**
 * Your hunt's journal, and what's new since you were last here. Each time you look at your
 * hunt, where each goal had got to is noted down; next time, anything that's moved on since
 * (a goal finished, a checkpoint passed) is shown, and written in the journal with its date.
 * So is each day you unlocked achievements in a game you're hunting.
 * Like your hunt, it's kept on this device for each Xbox account, and the journal goes in
 * your backups.
 */
import { CHECKPOINTS, checkpointsOf } from "./hunt";
import type { Store } from "./storage";
import type { Achievement } from "./xbox/achievements";

export const SEEN_KEY = "huntSeen:";
export const JOURNAL_KEY = "huntJournal:";
export const JOURNAL_SIZE = 500; // the newest are kept
/** Days older than this still go in the journal, but aren't news: there may be a lot of them. */
export const NEWS_DAYS = 7;

/** Where a goal had got to: for a game, its gamerscore too (when Xbox says what's in it). */
export interface GoalState {
  name: string;
  done: boolean;
  earned?: number;
  total?: number;
}

export type Seen = Record<string, GoalState>; // by goal key

export type JournalEntry =
  | { kind: "finished"; key: string; name: string; at: string }
  | { kind: "checkpoint"; key: string; name: string; percent: number; at: string }
  /** A day you unlocked achievements in a game you're hunting; `at` is the last of them. */
  | {
      kind: "day";
      key: string;
      name: string;
      day: string; // "2026-12-07", on this device's calendar
      count: number;
      gamerscore: number;
      at: string;
    };

export type DayEntry = Extract<JournalEntry, { kind: "day" }>;

/** A game you're hunting, and its achievements: to find the days you unlocked some. */
export interface HuntedGame {
  key: string;
  name: string;
  addedAt: string;
  achievements: readonly Achievement[];
}

const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-12-07": the day, as this device's calendar has it. */
export const dayOf = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * Each day you unlocked achievements in a game you're hunting, since you added it: so every
 * step counts, not just the milestones. What you'd unlocked before adding it isn't counted.
 */
export function daysOf(games: readonly HuntedGame[]): DayEntry[] {
  const days: DayEntry[] = [];
  for (const game of games) {
    const added = Date.parse(game.addedAt);
    const byDay = new Map<string, { count: number; gamerscore: number; at: string }>();
    for (const a of game.achievements) {
      if (!a.isUnlocked || !a.unlockedAt || !(Date.parse(a.unlockedAt) >= added)) continue;
      const day = dayOf(a.unlockedAt);
      const was = byDay.get(day) ?? { count: 0, gamerscore: 0, at: a.unlockedAt };
      byDay.set(day, {
        count: was.count + 1,
        gamerscore: was.gamerscore + a.gamerscore,
        at: Date.parse(a.unlockedAt) > Date.parse(was.at) ? a.unlockedAt : was.at,
      });
    }
    for (const [day, d] of byDay)
      days.push({ kind: "day", key: game.key, name: game.name, day, ...d });
  }
  return days;
}

/**
 * When a goal was finished (or a game's checkpoint passed, given its percent), if that's
 * known: otherwise it's dated when it was noticed.
 */
export type WhenReached = (key: string, percent?: number) => string | undefined;

/**
 * When a game's achievements reached a checkpoint, or all of them were unlocked (no percent):
 * the unlock that took you there.
 */
export function reachedAt(
  achievements: readonly Achievement[],
  percent?: number,
): string | undefined {
  const total = achievements.reduce((sum, a) => sum + a.gamerscore, 0);
  const unlocks = achievements
    .filter((a) => a.isUnlocked && a.unlockedAt && Number.isFinite(Date.parse(a.unlockedAt)))
    .sort((a, b) => Date.parse(a.unlockedAt as string) - Date.parse(b.unlockedAt as string));
  if (percent === undefined) return unlocks.at(-1)?.unlockedAt;
  const needed = Math.ceil((total * percent) / 100);
  let earned = 0;
  for (const a of unlocks) {
    earned += a.gamerscore;
    if (total > 0 && earned >= needed) return a.unlockedAt;
  }
  return undefined;
}

/**
 * What's moved on between two looks at your hunt. Goals new since last time have nothing to
 * compare with, so they're just noted; so is everything, the first time. A checkpoint counts
 * only if the game's total was known last time too: otherwise every checkpoint already
 * passed would look new the day Xbox first says what's in a game.
 */
export function changesSince(
  before: Seen | undefined,
  now: Seen,
  at: string,
  doneAt: WhenReached = () => undefined,
): JournalEntry[] {
  if (!before) return [];
  const changes: JournalEntry[] = [];
  for (const [key, state] of Object.entries(now)) {
    const was = before[key];
    if (!was) continue;
    if (state.done && !was.done) {
      changes.push({ kind: "finished", key, name: state.name, at: doneAt(key) ?? at });
      continue;
    }
    if (state.done || !was.total || !state.total) continue;
    const passed = checkpointsOf(state.earned ?? 0, state.total).passed;
    const wasPassed = checkpointsOf(was.earned ?? 0, was.total).passed;
    for (const percent of CHECKPOINTS.slice(wasPassed, passed))
      changes.push({
        kind: "checkpoint",
        key,
        name: state.name,
        percent,
        at: doneAt(key, percent) ?? at,
      });
  }
  return changes;
}

// --- Telling it ----------------------------------------------------------------------------

/** What happened in one game (or to one achievement): its entries, told together. */
export interface Line {
  key: string;
  name: string;
  at: string; // the latest of them
  unlocked: { count: number; gamerscore: number } | undefined;
  percents: number[]; // checkpoints passed, lowest first
  finished: boolean;
}

/** Entries told a line per goal, newest first: "Unlocked 2 in Halo Infinite… and finished it". */
export function linesOf(entries: readonly JournalEntry[]): Line[] {
  const lines = new Map<string, Line>();
  for (const e of entries) {
    const line = lines.get(e.key) ?? {
      key: e.key,
      name: e.name,
      at: e.at,
      unlocked: undefined,
      percents: [],
      finished: false,
    };
    if (Date.parse(e.at) > Date.parse(line.at)) line.at = e.at;
    if (e.kind === "finished") line.finished = true;
    else if (e.kind === "checkpoint") line.percents.push(e.percent);
    else
      line.unlocked = {
        count: (line.unlocked?.count ?? 0) + e.count,
        gamerscore: (line.unlocked?.gamerscore ?? 0) + e.gamerscore,
      };
    lines.set(e.key, line);
  }
  for (const line of lines.values()) line.percents.sort((a, b) => a - b);
  return [...lines.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The journal a day at a time, newest first: each date once, then what happened that day. */
export function journalDays(entries: readonly JournalEntry[]): { day: string; lines: Line[] }[] {
  const days = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    const day = e.kind === "day" ? e.day : dayOf(e.at);
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  return [...days]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, those]) => ({ day, lines: linesOf(those) }));
}

// --- Reading saved copies ----------------------------------------------------------------

const isDate = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 300;
const isKey = (value: unknown): value is string =>
  typeof value === "string" && /^(game\/\d{1,12}|achievement\/\d{1,12}\/[^/\s]{1,64})$/.test(value);

function cleanEntry(value: unknown): JournalEntry | undefined {
  const entry = value as Record<string, unknown> | null;
  if (!isKey(entry?.key) || !isName(entry.name) || !isDate(entry.at)) return undefined;
  const { key, name, at } = entry;
  if (entry.kind === "finished") return { kind: "finished", key, name, at };
  if (entry.kind === "checkpoint" && CHECKPOINTS.some((c) => c === entry.percent))
    return { kind: "checkpoint", key, name, percent: entry.percent as number, at };
  const count = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (
    entry.kind === "day" &&
    typeof entry.day === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(entry.day) &&
    count(entry.count) &&
    (entry.count as number) > 0 &&
    count(entry.gamerscore)
  ) {
    const {
      day,
      count: n,
      gamerscore,
    } = entry as { day: string; count: number; gamerscore: number };
    return { kind: "day", key, name, day, count: n, gamerscore, at };
  }
  return undefined;
}

/** One moment: a later copy of it (a day with more unlocks, say) takes its place. */
export const entryId = (e: JournalEntry) =>
  e.kind === "finished"
    ? `${e.key} finished`
    : e.kind === "checkpoint"
      ? `${e.key} ${e.percent}%`
      : `${e.key} ${e.day}`;

/** Journal entries from a saved copy or a backup, newest first, each once. */
export function cleanJournal(value: unknown): JournalEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const entries: JournalEntry[] = [];
  for (const item of value) {
    const entry = cleanEntry(item);
    if (!entry || seen.has(entryId(entry))) continue;
    seen.add(entryId(entry));
    entries.push(entry);
  }
  return entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, JOURNAL_SIZE);
}

function cleanSeen(value: unknown): Seen | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const seen: Seen = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const state = raw as Record<string, unknown> | null;
    if (!isKey(key) || !isName(state?.name) || typeof state.done !== "boolean") continue;
    const count = (n: unknown) => (typeof n === "number" && n >= 0 ? { value: n } : undefined);
    const earned = count(state.earned);
    const total = count(state.total);
    seen[key] = {
      name: state.name,
      done: state.done,
      ...(earned ? { earned: earned.value } : {}),
      ...(total ? { total: total.value } : {}),
    };
  }
  return seen;
}

// --- Keeping it ----------------------------------------------------------------------------

export class Journal {
  constructor(
    private readonly store: Store,
    private readonly xuid: string,
  ) {}

  async entries(): Promise<JournalEntry[]> {
    return cleanJournal(await this.store.get<unknown>(`${JOURNAL_KEY}${this.xuid}`));
  }

  /**
   * Notes where your goals have got to. Anything that's moved on since last time goes in the
   * journal, and is given back to show.
   */
  async look(
    now: Seen,
    at: string,
    doneAt?: WhenReached,
    days: readonly DayEntry[] = [],
  ): Promise<{ changes: JournalEntry[]; entries: JournalEntry[] }> {
    const before = cleanSeen(await this.store.get<unknown>(`${SEEN_KEY}${this.xuid}`));
    const kept = await this.entries();
    // A day's new if it isn't in the journal yet, or you've unlocked more on it since.
    const had = new Map(kept.map((e) => [entryId(e), e]));
    const newDays = days.filter((d) => {
      const was = had.get(entryId(d));
      return !(was?.kind === "day" && was.count === d.count && was.gamerscore === d.gamerscore);
    });
    const changes = changesSince(before, now, at, doneAt);
    await this.store.set(`${SEEN_KEY}${this.xuid}`, now);
    if (!changes.length && !newDays.length) return { changes, entries: kept };
    // Milestones first: the day you finish a game, that reads better above the day's unlocks.
    const entries = cleanJournal([...changes, ...newDays, ...kept]);
    await this.store.set(`${JOURNAL_KEY}${this.xuid}`, entries);
    const recent = Date.parse(at) - NEWS_DAYS * 24 * 60 * 60 * 1000;
    const news = newDays.filter((d) => Date.parse(d.at) >= recent);
    return { changes: [...changes, ...news], entries };
  }

  /** Adds a backup's journal to this one: each moment once, newest first. */
  async restore(from: readonly JournalEntry[]): Promise<JournalEntry[]> {
    const entries = cleanJournal([...(await this.entries()), ...from]);
    await this.store.set(`${JOURNAL_KEY}${this.xuid}`, entries);
    return entries;
  }
}
