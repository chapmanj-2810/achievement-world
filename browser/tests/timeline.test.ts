import { describe, expect, it } from "vitest";
import {
  buildTimeline,
  buildTimelineSince,
  chartSeries,
  DAY_MS,
  type GameUnlocks,
  isEmpty,
  type Measure,
  RANGE_LABELS,
  RANGES,
  rangeStart,
  runningTotals,
  totalNow,
  type Unlock,
  undatedSince,
  unlockWindows,
} from "../src/timeline";
import {
  formatRange,
  gained,
  niceStep,
  timeTicks,
  yAxis,
  yearTicks,
} from "../src/ui/ProgressChart";
import type { Achievement } from "../src/xbox/achievements";
import { parseTitleHistory, type Title } from "../src/xbox/titles";
import { rawTitle } from "./fakes";

const day = (year: number, month: number, d = 1) => Date.UTC(year, month - 1, d);
const iso = (time: number) => new Date(time).toISOString();

const NOW = day(2026, 12, 3);
const FIRST_XBOX = day(2007, 10);
const LAST_PLAYED = day(2013, 1);

function game(
  lastPlayed: number | null = LAST_PLAYED, // null: Xbox has no date
  { completed = false, mythic = false } = {},
): Title {
  const raw = rawTitle(
    { titleHistory: lastPlayed === null ? null : { lastTimePlayed: iso(lastPlayed) } },
    { currentGamerscore: completed ? 100 : 0, totalGamerscore: 100, isMythic: mythic },
  );
  return parseTitleHistory({ titles: [raw] })[0] as Title;
}

let nextId = 0;
const ach = (at: number | undefined, gamerscore = 10, unlocked = true): Achievement => ({
  id: String(nextId++),
  name: "A",
  description: "",
  gamerscore,
  isUnlocked: unlocked,
  unlockedAt: at === undefined ? undefined : iso(at),
  isSecret: false,
  iconUrl: undefined,
  unlockedByPercent: undefined,
});

function windows(achievements: Achievement[], lastPlayed: number | null = LAST_PLAYED) {
  const [result] = unlockWindows([{ title: game(lastPlayed), achievements }], FIRST_XBOX, NOW);
  return result?.unlocks.map((u) => [u.earliest, u.latest]);
}

describe("unlock windows", () => {
  it("dated unlocks are exact", () => {
    expect(windows([ach(day(2012, 3, 23))])).toEqual([[day(2012, 3, 23), day(2012, 3, 23)]]);
  });

  it("an undated unlock between two dated ones is bounded by them", () => {
    // Newest first, as Xbox lists them: the undated one came between the other two.
    const result = windows([ach(day(2012, 3, 23)), ach(undefined), ach(day(2012, 3, 22))]);
    expect(result?.[1]).toEqual([day(2012, 3, 22), day(2012, 3, 23)]);
  });

  it("undated ones older than every dated one start at your first Xbox", () => {
    const result = windows([ach(day(2012, 4, 28)), ach(undefined), ach(undefined)]);
    expect(result?.slice(1)).toEqual([
      [FIRST_XBOX, day(2012, 4, 28)],
      [FIRST_XBOX, day(2012, 4, 28)],
    ]);
  });

  it("undated ones newer than every dated one end when the game was last played", () => {
    const result = windows([ach(undefined), ach(day(2010, 12, 11))]);
    expect(result?.[0]).toEqual([day(2010, 12, 11), day(2013, 1)]);
  });

  it("a game with no dates spans your first Xbox to when it was last played", () => {
    expect(windows([ach(undefined)], day(2012, 12))).toEqual([[FIRST_XBOX, day(2012, 12)]]);
  });

  it("with no last-played date, falls back to now", () => {
    expect(windows([ach(undefined)], null)).toEqual([[FIRST_XBOX, NOW]]);
  });

  it("ignores a last-played date before a dated unlock", () => {
    // Xbox's "last played" can lag; an unlock after it proves the game was played later.
    const result = windows([ach(undefined), ach(day(2014, 5))], day(2013, 1));
    expect(result?.[0]).toEqual([day(2014, 5), day(2014, 5)]);
  });

  it("an undated unlock between two at the same moment still counts as undated", () => {
    const same = day(2026, 2, 20);
    const games = unlockWindows(
      [{ title: game(), achievements: [ach(same), ach(undefined), ach(same)] }],
      FIRST_XBOX,
      NOW,
    );
    const middle = games[0]?.unlocks[1];
    expect([middle?.earliest, middle?.latest]).toEqual([same, same]);
    expect(buildTimeline(games).undated).toHaveLength(1);
  });

  it("an out-of-order list falls back to the widest window", () => {
    const result = windows([ach(day(2011, 1)), ach(undefined), ach(day(2012, 1))]);
    expect(result?.[1]).toEqual([FIRST_XBOX, day(2013, 1)]);
  });

  it("a first Xbox date after a dated unlock gives way to Xbox's date", () => {
    const [result] = unlockWindows(
      [{ title: game(), achievements: [ach(day(2008, 5)), ach(undefined)] }],
      day(2009, 1),
      NOW,
    );
    const undated = result?.unlocks[1];
    expect([undated?.earliest, undated?.latest]).toEqual([day(2008, 5), day(2008, 5)]);
  });

  it("without a first Xbox date, the earliest dated unlock is the floor", () => {
    const [first] = unlockWindows(
      [
        { title: game(), achievements: [ach(day(2012, 4)), ach(undefined)] },
        { title: game(), achievements: [ach(day(2010, 10))] },
      ],
      undefined,
      NOW,
    );
    const undated = first?.unlocks[1];
    expect([undated?.earliest, undated?.latest]).toEqual([day(2010, 10), day(2012, 4)]);
  });

  it("ignores locked achievements", () => {
    expect(windows([ach(day(2012, 1)), ach(undefined, 10, false)])).toEqual([
      [day(2012, 1), day(2012, 1)],
    ]);
  });
});

it("running totals have a high and a low edge", () => {
  const events = [
    { earliest: day(2010, 1), latest: day(2010, 1), amount: 10 },
    { earliest: day(2009, 1), latest: day(2011, 1), amount: 20 },
  ];
  expect(runningTotals(events)).toEqual([
    { at: day(2009, 1), high: 20, low: 0 },
    { at: day(2010, 1), high: 30, low: 10 },
    { at: day(2011, 1), high: 30, low: 30 },
  ]);
});

describe("timeline", () => {
  // A game unlocked 2010-2012, with one undated unlock somewhere between 2009 and 2011.
  const UNLOCKS: Unlock[] = [
    { earliest: day(2012, 1), latest: day(2012, 1), gamerscore: 30, isDated: true },
    { earliest: day(2009, 1), latest: day(2011, 1), gamerscore: 20, isDated: false },
    { earliest: day(2010, 1), latest: day(2010, 1), gamerscore: 10, isDated: true },
  ];
  const totals = (games: GameUnlocks[], measure: Measure) =>
    buildTimeline(games).series[measure].map((t) => [t.at, t.high, t.low]);

  it("counts gamerscore and achievements", () => {
    const games = [{ title: game(), unlocks: UNLOCKS }];
    expect(totals(games, "gamerscore")).toEqual([
      [day(2009, 1), 20, 0],
      [day(2010, 1), 30, 10],
      [day(2011, 1), 30, 30],
      [day(2012, 1), 60, 60],
    ]);
    expect(totals(games, "achievements").at(-1)).toEqual([day(2012, 1), 3, 3]);
    const timeline = buildTimeline(games);
    expect([undatedSince(timeline, 0), timeline.start]).toEqual([
      { count: 1, gamerscore: 20 },
      day(2009, 1),
    ]);
    // Only those that could have happened since a date.
    expect(undatedSince(timeline, day(2011, 1, 2))).toEqual({ count: 0, gamerscore: 0 });
  });

  it("a game is played from its first unlock", () => {
    // Started in 2009 at the earliest (the undated unlock), and by 2010 for certain.
    expect(totals([{ title: game(), unlocks: UNLOCKS }], "games")).toEqual([
      [day(2009, 1), 1, 0],
      [day(2010, 1), 1, 1],
    ]);
  });

  it("a completed game is completed at its last unlock", () => {
    const completed = game(LAST_PLAYED, { completed: true });
    expect(totals([{ title: completed, unlocks: UNLOCKS }], "completions")).toEqual([
      [day(2012, 1), 1, 1],
    ]);
    expect(totals([{ title: game(), unlocks: UNLOCKS }], "completions")).toEqual([]);
  });

  it("a game could have become Mythic any time from its first unlock to its last", () => {
    // Xbox doesn't say which achievements are DLC, so base-game completion can't be pinned.
    const mythic = game(LAST_PLAYED, { mythic: true });
    expect(totals([{ title: mythic, unlocks: UNLOCKS }], "mythics")).toEqual([
      [day(2009, 1), 1, 0],
      [day(2012, 1), 1, 1],
    ]);
  });

  it("games without unlocks count for nothing", () => {
    const games = [{ title: game(LAST_PLAYED, { completed: true, mythic: true }), unlocks: [] }];
    expect(Object.values(buildTimeline(games).series)).toEqual([[], [], [], [], []]);
  });

  it("says where each total stands now", () => {
    const timeline = buildTimeline([{ title: game(), unlocks: UNLOCKS }]);
    expect(totalNow(timeline, "gamerscore")).toBe(60);
    expect(totalNow(timeline, "completions")).toBe(0);
  });

  it("can be empty", () => {
    const timeline = buildTimeline([]);
    expect(isEmpty(timeline)).toBe(true);
    expect(totalNow(timeline, "gamerscore")).toBe(0);
  });
});

describe("timeline since a date", () => {
  // Today's totals: 100 G from an old game, plus a recent game's 30 G.
  const old = { title: game(day(2012, 1)), unlocks: [] as Unlock[] };
  const recent: GameUnlocks = {
    title: game(day(2026, 11)),
    unlocks: [
      { earliest: day(2026, 11), latest: day(2026, 11), gamerscore: 20, isDated: true },
      // Undated: sometime between the old game and the 1st November.
      { earliest: day(2012, 1), latest: day(2026, 11), gamerscore: 10, isDated: false },
    ],
  };
  const totals = { gamerscore: 130, achievements: 12, games: 2, completions: 0, mythics: 0 };
  const since = day(2025, 12);

  it("works back from today's totals", () => {
    const timeline = buildTimelineSince([recent], totals, since);
    expect(chartSeries(timeline.series.gamerscore, since, NOW)).toEqual([
      { day: since / DAY_MS, high: 110, low: 100 }, // the undated one might have happened yet
      { day: day(2026, 11) / DAY_MS, high: 130, low: 130 },
      { day: Math.floor(NOW / DAY_MS), high: 130, low: 130 },
    ]);
    expect(timeline.start).toBe(since);
    expect(undatedSince(timeline, since)).toEqual({ count: 1, gamerscore: 10 });
    expect(totalNow(timeline, "games")).toBe(2);
    expect(old.unlocks).toEqual([]);
  });

  it("is empty with nothing unlocked", () => {
    const none = { gamerscore: 0, achievements: 0, games: 0, completions: 0, mythics: 0 };
    expect(isEmpty(buildTimelineSince([], none, since))).toBe(true);
  });

  it("finds where each range starts", () => {
    expect(rangeStart("all", NOW)).toBeUndefined();
    expect(rangeStart("year", NOW)).toBe(NOW - 365 * DAY_MS);
    expect(RANGES.map((r) => RANGE_LABELS[r])).toEqual([
      "Past month",
      "Past year",
      "Past 5 years",
      "All time",
    ]);
  });
});

describe("chart series", () => {
  const at = (d: number, hours: number) => d + hours * 3_600_000;

  it("keeps each day's closing totals, from nothing at the start to today", () => {
    const totals = [
      { at: at(day(2010, 1, 5), 9), high: 10, low: 10 },
      { at: at(day(2010, 1, 5), 21), high: 25, low: 20 },
      { at: day(2011, 6, 1), high: 30, low: 30 },
    ];
    const toDay = (time: number) => Math.floor(time / DAY_MS);
    expect(chartSeries(totals, day(2009, 1), NOW)).toEqual([
      { day: toDay(day(2009, 1)), high: 0, low: 0 },
      { day: toDay(day(2010, 1, 5)), high: 25, low: 20 },
      { day: toDay(day(2011, 6, 1)), high: 30, low: 30 },
      { day: toDay(NOW), high: 30, low: 30 },
    ]);
  });

  it("can start partway, at the totals on that day", () => {
    const totals = [
      { at: day(2010, 1), high: 10, low: 10 },
      { at: day(2011, 1), high: 20, low: 20 },
    ];
    const toDay = (time: number) => Math.floor(time / DAY_MS);
    expect(chartSeries(totals, day(2010, 6), NOW)).toEqual([
      { day: toDay(day(2010, 6)), high: 10, low: 10 },
      { day: toDay(day(2011, 1)), high: 20, low: 20 },
      { day: toDay(NOW), high: 20, low: 20 },
    ]);
  });

  it("doesn't repeat the start or today", () => {
    const totals = [
      { at: day(2009, 1), high: 5, low: 0 },
      { at: NOW, high: 5, low: 5 },
    ];
    expect(chartSeries(totals, day(2009, 1), NOW)).toHaveLength(2);
    expect(chartSeries([], day(2009, 1), NOW)).toEqual([]);
  });
});

describe("chart axes", () => {
  it("picks round gridline steps", () => {
    expect([niceStep(65_945, 4), niceStep(92, 4), niceStep(3, 4), niceStep(0, 4)]).toEqual([
      20_000, 25, 1, 1,
    ]);
  });

  it("labels years without crowding them", () => {
    const toDay = (year: number) => Date.UTC(year, 0, 1) / DAY_MS;
    expect(yearTicks(toDay(2008) + 100, toDay(2012) + 5, 800)).toEqual([2009, 2010, 2011, 2012]);
    expect(yearTicks(toDay(2006), toDay(2026), 300)).toEqual([2010, 2015, 2020, 2025]);
    expect(yearTicks(toDay(2006), toDay(2026), 100)).toEqual([2010, 2020]);
  });

  it("labels months for a year, with the year at January", () => {
    const toDay = (y: number, m: number, d = 1) => Date.UTC(y, m - 1, d) / DAY_MS;
    const labels = (width: number) =>
      timeTicks(toDay(2025, 12, 4), toDay(2026, 12, 4), width).map((t) => t.label);
    expect(labels(700)).toEqual([
      "2026",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sept",
      "Oct",
      "Nov",
      "Dec",
    ]);
    expect(labels(300)).toEqual(["2026", "Mar", "May", "Jul", "Sept", "Nov"]);
    expect(timeTicks(toDay(2021, 12, 4), toDay(2026, 12, 4), 300).map((t) => t.label)).toEqual([
      "2022",
      "2023",
      "2024",
      "2025",
      "2026",
    ]);
  });

  it("labels weeks, from Mondays, for a month", () => {
    const toDay = (m: number, d: number) => Date.UTC(2026, m - 1, d) / DAY_MS;
    const ticks = timeTicks(toDay(11, 4), toDay(12, 4), 300);
    expect(ticks.map((t) => t.label)).toEqual(["9 Nov", "16 Nov", "23 Nov", "30 Nov"]);
    expect(ticks.every((t) => new Date(t.day * DAY_MS).getUTCDay() === 1)).toBe(true);
  });

  it("zooms in on the change, unless the chart starts from nothing", () => {
    const at = (high: number, low = high) => ({ day: 0, high, low });
    expect(yAxis([at(0), at(92)])).toEqual([0, 100, 25]);
    expect(yAxis([at(8830), at(9600)])).toEqual([8800, 9600, 200]);
    expect(yAxis([at(500), at(500)])).toEqual([0, 600, 200]); // nothing changed
  });

  it("says how much a total grew", () => {
    const at = (high: number, low = high) => ({ day: 0, high, low });
    expect(gained([at(8830), at(9600)])).toBe("+770");
    expect(gained([at(110, 100), at(130)])).toBe("+20–30");
    expect(gained([])).toBeUndefined();
  });

  it("shows a range only while the edges differ", () => {
    expect([formatRange(5, 5), formatRange(1200, 1500)]).toEqual(["5", "1,200–1,500"]);
  });
});
