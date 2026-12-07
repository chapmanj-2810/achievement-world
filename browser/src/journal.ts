/**
 * Your hunt's journal, and what's new since you were last here. Each time you look at your
 * hunt, where each goal had got to is noted down; next time, anything that's moved on since
 * (a goal finished, a checkpoint passed) is shown, and written in the journal with its date.
 * Like your hunt, it's kept on this device for each Xbox account, and the journal goes in
 * your backups.
 */
import { CHECKPOINTS, checkpointsOf } from "./hunt";
import type { Store } from "./storage";

export const SEEN_KEY = "huntSeen:";
export const JOURNAL_KEY = "huntJournal:";
export const JOURNAL_SIZE = 200; // the newest are kept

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
  | { kind: "checkpoint"; key: string; name: string; percent: number; at: string };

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
  doneAt: (key: string) => string | undefined = () => undefined,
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
      changes.push({ kind: "checkpoint", key, name: state.name, percent, at });
  }
  return changes;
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
  return undefined;
}

const entryId = (e: JournalEntry) =>
  e.kind === "finished" ? `${e.key} finished` : `${e.key} ${e.percent}%`;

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
    doneAt?: (key: string) => string | undefined,
  ): Promise<{ changes: JournalEntry[]; entries: JournalEntry[] }> {
    const before = cleanSeen(await this.store.get<unknown>(`${SEEN_KEY}${this.xuid}`));
    const changes = changesSince(before, now, at, doneAt);
    await this.store.set(`${SEEN_KEY}${this.xuid}`, now);
    if (!changes.length) return { changes, entries: await this.entries() };
    const entries = cleanJournal([...changes, ...(await this.entries())]);
    await this.store.set(`${JOURNAL_KEY}${this.xuid}`, entries);
    return { changes, entries };
  }

  /** Adds a backup's journal to this one: each moment once, newest first. */
  async restore(from: readonly JournalEntry[]): Promise<JournalEntry[]> {
    const entries = cleanJournal([...(await this.entries()), ...from]);
    await this.store.set(`${JOURNAL_KEY}${this.xuid}`, entries);
    return entries;
  }
}
