/**
 * Your progress over time (gamerscore, achievements, games, completions and Mythic games),
 * including unlocks Xbox has no date for.
 *
 * Xbox 360 achievements unlocked offline have a placeholder date, so their real time is
 * unknown. But each game's unlocks come back in the order they happened, newest first,
 * with the undated ones in their true places. So an undated unlock happened:
 *
 * - no later than the dated unlock listed before it (or when the game was last played),
 * - no earlier than the dated unlock listed after it (or when you got your first Xbox).
 *
 * That gives each unlock a window of possible dates. Counting every unlock at the start
 * of its window gives the highest possible running total on each day; counting every one
 * at the end gives the lowest. The real history lies between the two.
 *
 * Per-game measures follow from their unlocks: a game was started at its first unlock and
 * completed at its last. Mythic is looser: it means every base-game achievement is
 * unlocked, but Xbox doesn't say which achievements are base game and which are DLC, so a
 * game could have become Mythic at any time from its first unlock to its last.
 *
 * Games whose dated unlocks aren't newest first (not seen on any real account, but the
 * data is Xbox's) fall back to the widest window: first Xbox to last played.
 *
 * Times are milliseconds since 1970.
 */
import type { Achievement } from "./xbox/achievements";
import { isCompleted, type Title } from "./xbox/titles";

export type Measure = "gamerscore" | "achievements" | "games" | "completions" | "mythics";

export const MEASURE_LABELS: Record<Measure, string> = {
  gamerscore: "Gamerscore",
  achievements: "Achievements",
  games: "Games played",
  completions: "Games completed",
  mythics: "Mythic games",
};
export const MEASURES = Object.keys(MEASURE_LABELS) as Measure[];

/**
 * One unlock and the window it happened in (earliest === latest when Xbox knows). An
 * undated unlock's window can also close up, between two unlocks at the same moment, so
 * whether Xbox gave a date is kept separately.
 */
export interface Unlock {
  earliest: number;
  latest: number;
  gamerscore: number;
  isDated: boolean;
}

export interface GameUnlocks {
  title: Title;
  unlocks: Unlock[];
}

/** Something that added `amount` to a total, sometime between earliest and latest. */
export interface TimelineEvent {
  earliest: number;
  latest: number;
  amount: number;
}

/** A running total just after `at`: the highest and lowest it could have been. */
export interface Total {
  at: number;
  high: number;
  low: number;
}

export interface Timeline {
  series: Record<Measure, Total[]>;
  undated: Unlock[]; // unlocks Xbox has no date for
  start: number; // the earliest any unlock could have happened, or where it starts from
}

export const isEmpty = (timeline: Timeline) =>
  !timeline.series.achievements.some((t) => t.high > 0);

/** The undated unlocks that could have happened since `from`, and their gamerscore. */
export function undatedSince(timeline: Timeline, from: number) {
  const undated = timeline.undated.filter((u) => u.latest >= from);
  return { count: undated.length, gamerscore: undated.reduce((sum, u) => sum + u.gamerscore, 0) };
}

/** Where a total stands today (both edges have met by then). */
export const totalNow = (timeline: Timeline, measure: Measure) =>
  timeline.series[measure].at(-1)?.low ?? 0;

const timeOf = (iso: string | undefined) => {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : undefined;
};

/**
 * Every game's unlocks with their windows. Each game's achievements must be in Xbox's
 * unlock order (newest first); locked ones are ignored.
 */
export function unlockWindows(
  games: readonly { title: Title; achievements: readonly Achievement[] }[],
  firstXbox: number | undefined,
  now: number,
): GameUnlocks[] {
  const unlocked = games.map(({ title, achievements }) => ({
    title,
    achievements: achievements.filter((a) => a.isUnlocked),
  }));
  const dated = unlocked.flatMap(({ achievements }) =>
    achievements.flatMap((a) => timeOf(a.unlockedAt) ?? []),
  );
  const floor = firstXbox ?? (dated.length ? dated.reduce((a, b) => Math.min(a, b)) : now);
  return unlocked.map(({ title, achievements }) => ({
    title,
    unlocks: gameWindows(title, achievements, floor, now),
  }));
}

function gameWindows(
  title: Title,
  achievements: readonly Achievement[],
  floor: number,
  now: number,
): Unlock[] {
  const times = achievements.map((a) => timeOf(a.unlockedAt));
  const known = times.filter((t) => t !== undefined);
  const ceiling = known.reduce((a, b) => Math.max(a, b), timeOf(title.lastPlayed) ?? now);
  const inOrder = known.every((t, i) => i === 0 || (known[i - 1] as number) >= t);
  return achievements.map((achievement, i) => {
    const { gamerscore } = achievement;
    const at = times[i];
    if (at !== undefined) return { earliest: at, latest: at, gamerscore, isDated: true };
    let latest = ceiling;
    let earliest = floor;
    if (inOrder) {
      latest = times.slice(0, i).findLast((t) => t !== undefined) ?? ceiling;
      earliest = times.slice(i + 1).find((t) => t !== undefined) ?? floor;
    }
    // A "first Xbox" date after a dated unlock can't be right; trust Xbox's date.
    return {
      earliest: Math.min(Math.max(earliest, floor), latest),
      latest,
      gamerscore,
      isDated: false,
    };
  });
}

export function measureEvents(games: readonly GameUnlocks[]): Record<Measure, TimelineEvent[]> {
  const events: Record<Measure, TimelineEvent[]> = {
    gamerscore: [],
    achievements: [],
    games: [],
    completions: [],
    mythics: [],
  };
  for (const { title, unlocks } of games) {
    if (!unlocks.length) continue;
    for (const u of unlocks) {
      events.gamerscore.push({ earliest: u.earliest, latest: u.latest, amount: u.gamerscore });
      events.achievements.push({ earliest: u.earliest, latest: u.latest, amount: 1 });
    }
    const earliests = unlocks.map((u) => u.earliest);
    const latests = unlocks.map((u) => u.latest);
    const first = { earliest: Math.min(...earliests), latest: Math.min(...latests), amount: 1 };
    const last = { earliest: Math.max(...earliests), latest: Math.max(...latests), amount: 1 };
    events.games.push(first);
    if (isCompleted(title)) events.completions.push(last);
    if (title.isMythic)
      events.mythics.push({ earliest: first.earliest, latest: last.latest, amount: 1 });
  }
  return events;
}

/** The totals at every moment either edge of the band changes. */
export function runningTotals(events: readonly TimelineEvent[]): Total[] {
  const high = new Map<number, number>();
  const low = new Map<number, number>();
  for (const e of events) {
    high.set(e.earliest, (high.get(e.earliest) ?? 0) + e.amount);
    low.set(e.latest, (low.get(e.latest) ?? 0) + e.amount);
  }
  const moments = [...new Set([...high.keys(), ...low.keys()])].sort((a, b) => a - b);
  let highTotal = 0;
  let lowTotal = 0;
  return moments.map((at) => {
    highTotal += high.get(at) ?? 0;
    lowTotal += low.get(at) ?? 0;
    return { at, high: highTotal, low: lowTotal };
  });
}

export function buildTimeline(games: readonly GameUnlocks[]): Timeline {
  const unlocks = games.flatMap((g) => g.unlocks);
  const events = measureEvents(games);
  return {
    series: Object.fromEntries(MEASURES.map((m) => [m, runningTotals(events[m])])) as Record<
      Measure,
      Total[]
    >,
    undated: unlocks.filter((u) => !u.isDated),
    start: unlocks.reduce((a, u) => Math.min(a, u.earliest), Number.POSITIVE_INFINITY),
  };
}

/** Where each total stands now, from the games list (games with something unlocked). */
export function totalsFromTitles(titles: readonly Title[]): Record<Measure, number> {
  return {
    gamerscore: titles.reduce((sum, t) => sum + t.currentGamerscore, 0),
    achievements: titles.reduce((sum, t) => sum + t.currentAchievements, 0),
    games: titles.length,
    completions: titles.filter(isCompleted).length,
    mythics: titles.filter((t) => t.isMythic).length,
  };
}

/**
 * Your progress since `from`, from only the games played since then. Nothing is unlocked
 * in a game after you last played it, so every change since `from` is in those games, and
 * working back from today's totals gives exact totals from `from` on. (Before `from`, the
 * totals leave out the other games, so the chart starts at `from`.)
 */
export function buildTimelineSince(
  games: readonly GameUnlocks[],
  totals: Record<Measure, number>,
  from: number,
): Timeline {
  const events = measureEvents(games);
  const series = (measure: Measure) => {
    const counted = events[measure].reduce((sum, e) => sum + e.amount, 0);
    // Everything from the other games, counted as being there by `from`.
    const earlier = totals[measure] - counted;
    const before = earlier ? [{ earliest: from, latest: from, amount: earlier }] : [];
    return runningTotals([...events[measure], ...before]);
  };
  return {
    series: Object.fromEntries(MEASURES.map((m) => [m, series(m)])) as Record<Measure, Total[]>,
    undated: games.flatMap((g) => g.unlocks.filter((u) => !u.isDated)),
    start: from,
  };
}

// --- Time ranges -----------------------------------------------------------------------

export type Range = "month" | "year" | "fiveYears" | "all";

export const RANGE_LABELS: Record<Range, string> = {
  month: "Past month",
  year: "Past year",
  fiveYears: "Past 5 years",
  all: "All time",
};
export const RANGES = Object.keys(RANGE_LABELS) as Range[];
/** The range buttons' shorter labels, so they fit beside the chart's title on a phone. */
export const RANGE_BUTTONS: Record<Range, string> = {
  month: "Month",
  year: "Year",
  fiveYears: "5 years",
  all: "All time",
};
const RANGE_DAYS: Record<Range, number | undefined> = {
  month: 30,
  year: 365,
  fiveYears: 5 * 365 + 1,
  all: undefined,
};

/** The range shown first: quick to load, as it only needs the games played in it. */
export const FIRST_RANGE: Range = "year";

/** Where a range starts (undefined for all time). */
export function rangeStart(range: Range, now: number): number | undefined {
  const days = RANGE_DAYS[range];
  return days === undefined ? undefined : now - days * DAY_MS;
}

// --- For the chart ---------------------------------------------------------------------

export const DAY_MS = 86_400_000;

/** A day (since 1970) and the highest and lowest the total could have been at its end. */
export interface DayTotal {
  day: number;
  high: number;
  low: number;
}

/**
 * One point per day with a change, from `start` to today: the chart starts at the totals
 * on that day (nothing, at the start of the timeline) and carries the latest on to today.
 */
export function chartSeries(totals: readonly Total[], start: number, now: number): DayTotal[] {
  const byDay = new Map<number, DayTotal>();
  for (const t of totals) {
    const day = Math.floor(t.at / DAY_MS);
    byDay.set(day, { day, high: t.high, low: t.low });
  }
  const startDay = Math.floor(start / DAY_MS);
  const all = [...byDay.values()];
  const before = all.filter((p) => p.day < startDay).at(-1);
  const series = all.filter((p) => p.day >= startDay);
  if (!series.length && !before) return [];
  if (!series[0] || series[0].day > startDay) {
    series.unshift({ day: startDay, high: before?.high ?? 0, low: before?.low ?? 0 });
  }
  const last = series.at(-1) as DayTotal;
  const today = Math.floor(now / DAY_MS);
  if (last.day < today) series.push({ ...last, day: today });
  return series;
}
