import { expect, it } from "vitest";
import {
  changesSince,
  cleanJournal,
  daysOf,
  JOURNAL_SIZE,
  Journal,
  type JournalEntry,
  journalDays,
  linesOf,
  reachedAt,
  type Seen,
} from "../src/journal";
import { MemoryStore } from "../src/storage";
import type { Achievement } from "../src/xbox/achievements";

const AT = "2026-12-07T09:00:00.000Z";
const halo = (earned: number, total = 1000, done = false) => ({
  name: "Halo Infinite",
  done,
  earned,
  total,
});

it("finds goals finished and checkpoints passed since last time", () => {
  const before: Seen = {
    "game/1": halo(200),
    "achievement/2/5": { name: "Champion", done: false },
    "game/3": halo(900),
  };
  const now: Seen = {
    "game/1": halo(600), // past 25% and 50%
    "achievement/2/5": { name: "Champion", done: true },
    "game/3": halo(1000, 1000, true), // finished: just that, not its last checkpoint too
    "game/4": halo(900), // new since last time: nothing to compare with
  };
  const unlocked = (key: string) =>
    key === "achievement/2/5" ? "2026-12-06T20:00:00.000Z" : undefined;
  expect(changesSince(before, now, AT, unlocked)).toEqual([
    { kind: "checkpoint", key: "game/1", name: "Halo Infinite", percent: 25, at: AT },
    { kind: "checkpoint", key: "game/1", name: "Halo Infinite", percent: 50, at: AT },
    { kind: "finished", key: "achievement/2/5", name: "Champion", at: "2026-12-06T20:00:00.000Z" },
    { kind: "finished", key: "game/3", name: "Halo Infinite", at: AT },
  ]);
  // The first look of all: nothing to compare with.
  expect(changesSince(undefined, now, AT)).toEqual([]);
});

it("doesn't count checkpoints the day Xbox first says what's in a game", () => {
  const before: Seen = { "game/1": { name: "Halo Infinite", done: false, earned: 0, total: 0 } };
  expect(changesSince(before, { "game/1": halo(800) }, AT)).toEqual([]);
});

it("keeps the journal and what was seen, per account", async () => {
  const store = new MemoryStore();
  const journal = new Journal(store, "2535");
  expect(await journal.look({ "game/1": halo(100) }, AT)).toEqual({ changes: [], entries: [] });
  const later = "2026-12-08T09:00:00.000Z";
  const { changes, entries } = await journal.look({ "game/1": halo(300) }, later);
  expect(changes).toEqual([
    { kind: "checkpoint", key: "game/1", name: "Halo Infinite", percent: 25, at: later },
  ]);
  expect(entries).toEqual(changes);
  // Looking again without any change adds nothing.
  expect((await journal.look({ "game/1": halo(300) }, later)).changes).toEqual([]);
  expect(await new Journal(store, "999").entries()).toEqual([]);
});

it("reads saved journals carefully, and merges a backup's in", async () => {
  const finished: JournalEntry = { kind: "finished", key: "game/1", name: "Halo Infinite", at: AT };
  const older: JournalEntry = {
    kind: "checkpoint",
    key: "game/1",
    name: "Halo Infinite",
    percent: 50,
    at: "2026-12-01T09:00:00.000Z",
  };
  expect(
    cleanJournal([
      older,
      finished,
      finished, // a repeat
      { ...finished, key: "../evil" },
      { ...older, percent: 33 },
      { ...finished, at: "whenever" },
      null,
    ]),
  ).toEqual([finished, older]);
  expect(cleanJournal("nope")).toEqual([]);
  const many = Array.from({ length: JOURNAL_SIZE + 5 }, (_, i) => ({
    ...finished,
    key: `game/${i + 10}`,
  }));
  expect(cleanJournal(many)).toHaveLength(JOURNAL_SIZE);

  const journal = new Journal(new MemoryStore(), "2535");
  await journal.restore([finished]);
  expect(await journal.restore([finished, older])).toEqual([finished, older]);
});

// Midday, so they fall on the same day wherever the tests run.
const unlocked = (id: string, at: string | undefined, gamerscore = 10): Achievement => ({
  id,
  name: `Achievement ${id}`,
  description: "",
  gamerscore,
  isUnlocked: at !== undefined,
  unlockedAt: at,
  isSecret: false,
  iconUrl: undefined,
  unlockedByPercent: undefined,
});
const valhalla = (achievements: Achievement[]) => ({
  key: "game/7",
  name: "Valhalla",
  addedAt: "2026-12-01T12:00:00.000Z",
  achievements,
});

it("notes each day you unlocked achievements in a game you're hunting, since adding it", () => {
  const days = daysOf([
    valhalla([
      unlocked("1", "2026-11-30T12:00:00.000Z"), // before it was added: not counted
      unlocked("2", "2026-12-06T11:00:00.000Z", 20),
      unlocked("3", "2026-12-06T13:00:00.000Z", 30),
      unlocked("4", "2026-12-07T12:00:00.000Z", 0),
      unlocked("5", undefined), // locked
    ]),
  ]);
  expect(days).toEqual([
    {
      kind: "day",
      key: "game/7",
      name: "Valhalla",
      day: "2026-12-06",
      count: 2,
      gamerscore: 50,
      at: "2026-12-06T13:00:00.000Z",
    },
    {
      kind: "day",
      key: "game/7",
      name: "Valhalla",
      day: "2026-12-07",
      count: 1,
      gamerscore: 0,
      at: "2026-12-07T12:00:00.000Z",
    },
  ]);
});

it("says a day's unlocks once, again if there are more, and only recent days as news", async () => {
  const journal = new Journal(new MemoryStore(), "2535");
  const yesterday = unlocked("2", "2026-12-06T12:00:00.000Z");
  const longAgo = unlocked("3", "2026-12-02T12:00:00.000Z"); // over a week before the look
  const look = (achievements: Achievement[]) =>
    journal.look({}, "2026-12-10T09:00:00.000Z", undefined, daysOf([valhalla(achievements)]));
  // The first look of all: days count, unlike checkpoints. The old one's only in the journal.
  const first = await look([longAgo, yesterday]);
  expect(first.changes).toMatchObject([{ day: "2026-12-06", count: 1 }]);
  expect(first.entries).toMatchObject([{ day: "2026-12-06" }, { day: "2026-12-02" }]);
  expect((await look([longAgo, yesterday])).changes).toEqual([]);
  // Another the same day: it's said again, and takes the place of what was there.
  const more = await look([longAgo, yesterday, unlocked("4", "2026-12-06T14:00:00.000Z")]);
  expect(more.changes).toMatchObject([{ day: "2026-12-06", count: 2, gamerscore: 20 }]);
  expect(more.entries).toMatchObject([{ day: "2026-12-06", count: 2 }, { day: "2026-12-02" }]);
});

it("reads saved days carefully", () => {
  const day: JournalEntry = {
    kind: "day",
    key: "game/7",
    name: "Valhalla",
    day: "2026-12-06",
    count: 2,
    gamerscore: 50,
    at: AT,
  };
  expect(
    cleanJournal([
      day,
      { ...day, count: 0 },
      { ...day, day: "yesterday" },
      { ...day, gamerscore: -1 },
    ]),
  ).toEqual([day]);
});

it("dates a checkpoint, or finishing, by the unlock that did it", () => {
  const list = [
    unlocked("1", "2026-12-03T12:00:00.000Z", 10),
    unlocked("2", "2026-12-05T12:00:00.000Z", 20),
    unlocked("3", "2026-12-04T12:00:00.000Z", 10),
    unlocked("4", undefined, 60),
  ];
  // In the order they were unlocked: 10, then 20, then 40 of 100 gamerscore.
  expect(reachedAt(list, 25)).toBe("2026-12-05T12:00:00.000Z");
  expect(reachedAt(list, 50)).toBeUndefined(); // 40 of 100
  expect(reachedAt(list)).toBe("2026-12-05T12:00:00.000Z"); // the latest
  const before: Seen = { "game/1": halo(0, 100) };
  const when = (_key: string, percent?: number) => (percent ? reachedAt(list, percent) : undefined);
  expect(changesSince(before, { "game/1": halo(40, 100) }, AT, when)).toMatchObject([
    { percent: 25, at: "2026-12-05T12:00:00.000Z" },
  ]);
});

it("tells the journal a day at a time, a line for each game", () => {
  const entry = (e: Partial<JournalEntry> & Pick<JournalEntry, "kind">) =>
    ({
      key: "game/1",
      name: "Halo Infinite",
      at: "2026-12-06T15:00:00.000Z",
      ...e,
    }) as JournalEntry;
  const entries = cleanJournal([
    entry({ kind: "finished", at: "2026-12-06T17:00:00.000Z" }),
    entry({ kind: "day", day: "2026-12-06", count: 2, gamerscore: 100 }),
    entry({ kind: "checkpoint", key: "game/5", name: "Speedway", percent: 50 }),
    entry({ kind: "checkpoint", key: "game/5", name: "Speedway", percent: 25 }),
    entry({
      kind: "finished",
      key: "achievement/2/5",
      name: "Champion",
      at: "2026-12-05T12:00:00.000Z",
    }),
  ]);
  const days = journalDays(entries);
  expect(days.map((d) => d.day)).toEqual(["2026-12-06", "2026-12-05"]);
  expect(days[0]?.lines).toEqual([
    {
      key: "game/1",
      name: "Halo Infinite",
      at: "2026-12-06T17:00:00.000Z",
      unlocked: { count: 2, gamerscore: 100 },
      percents: [],
      finished: true,
    },
    {
      key: "game/5",
      name: "Speedway",
      at: "2026-12-06T15:00:00.000Z",
      unlocked: undefined,
      percents: [25, 50],
      finished: false,
    },
  ]);
  // In the news, a game's days are added up.
  const news = linesOf([
    entry({ kind: "day", day: "2026-12-06", count: 2, gamerscore: 100 }),
    entry({ kind: "day", day: "2026-12-07", count: 1, gamerscore: 5 }),
  ]);
  expect(news).toMatchObject([{ unlocked: { count: 3, gamerscore: 105 } }]);
});
