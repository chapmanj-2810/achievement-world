import { expect, it } from "vitest";
import {
  changesSince,
  cleanJournal,
  JOURNAL_SIZE,
  Journal,
  type JournalEntry,
  type Seen,
} from "../src/journal";
import { MemoryStore } from "../src/storage";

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
