import { describe, expect, it } from "vitest";
import {
  HALL_OF_FAME_KEY,
  HALL_OF_FAME_SLOTS,
  HallOfFame,
  HallOfFameFullError,
  noteOrder,
  profileStats,
  rarest,
  rarestFirst,
  recent,
  SHOWCASE_SIZE,
} from "../src/profile";
import { MemoryStore } from "../src/storage";
import { emptySlots } from "../src/ui/ProfilePage";
import type { Achievement } from "../src/xbox/achievements";
import { parseTitleHistory, type Title } from "../src/xbox/titles";
import { rawTitle } from "./fakes";

const title = (titleId: string, name: string, achievement = {}): Title =>
  parseTitleHistory({ titles: [rawTitle({ titleId, name }, achievement)] })[0] as Title;

const achievement = (id: string, percent?: number, unlocked = true): Achievement => ({
  id,
  name: `Achievement ${id}`,
  description: "",
  gamerscore: 10,
  isUnlocked: unlocked,
  unlockedAt: undefined,
  isSecret: false,
  iconUrl: undefined,
  unlockedByPercent: percent,
});

it("adds up your stats from your games", () => {
  const titles = [
    title("1", "Done", {
      currentGamerscore: 1000,
      totalGamerscore: 1000,
      currentAchievements: 50,
      isMythic: true,
    }),
    title("2", "Started", { currentGamerscore: 10, currentAchievements: 1 }),
  ];
  const profile = { gamertag: "Tester", gamerscore: 1010, gamerpicUrl: undefined };
  expect(profileStats(profile, titles)).toEqual({
    gamerscore: 1010,
    gamesPlayed: 2,
    gamesCompleted: 1,
    mythics: 1,
    achievementsUnlocked: 51,
  });
});

describe("rarest", () => {
  it("lists the rarest first, at most two per game, skipping those without rarity", () => {
    const minecraft = title("1", "Minecraft");
    const halo = title("2", "Halo");
    const shown = rarest([
      {
        title: minecraft,
        unlocked: [achievement("a", 0.1), achievement("b", 0.2), achievement("c", 0.3)],
      },
      {
        title: halo,
        unlocked: [achievement("d", 0.2), achievement("e"), achievement("f", 0.05, false)],
      },
    ]);
    expect(shown.map((e) => [e.titleName, e.achievement.id])).toEqual([
      ["Minecraft", "a"],
      ["Halo", "d"], // ties go by game name
      ["Minecraft", "b"],
    ]);
  });

  it("fills one row at most", () => {
    const games = Array.from({ length: 30 }, (_, i) => ({
      title: title(String(i), `Game ${i}`),
      unlocked: [achievement("x", i + 1)],
    }));
    expect(rarest(games)).toHaveLength(SHOWCASE_SIZE);
  });
});

describe("recent", () => {
  const at = (id: string, unlockedAt: string | undefined, unlocked = true) => ({
    ...achievement(id, 1, unlocked),
    unlockedAt,
  });

  it("lists the latest unlocks across games, newest first, leaving out undated and locked ones", () => {
    const shown = recent([
      {
        title: title("1", "Halo"),
        unlocked: [
          at("a", "2026-11-01T10:00:00Z"),
          at("b", undefined),
          at("c", "2026-12-02T10:00:00Z"),
        ],
      },
      {
        title: title("2", "Gears"),
        unlocked: [at("d", "2026-11-20T10:00:00Z"), at("e", "2026-12-03T10:00:00Z", false)],
      },
    ]);
    expect(shown.map((e) => [e.titleName, e.achievement.id])).toEqual([
      ["Halo", "c"],
      ["Gears", "d"],
      ["Halo", "a"],
    ]);
  });

  it("fills one row at most, all from one game if that's what you've been playing", () => {
    const unlocked = Array.from({ length: 30 }, (_, i) =>
      at(String(i), new Date(Date.UTC(2026, 10, 1 + i)).toISOString()),
    );
    const shown = recent([{ title: title("1", "Halo"), unlocked }]);
    expect(shown).toHaveLength(SHOWCASE_SIZE);
    expect(shown[0]?.achievement.id).toBe("29");
  });
});

it("orders the picker's achievements rarest first, those without rarity last", () => {
  const sorted = rarestFirst([
    achievement("a"),
    achievement("b", 5),
    achievement("c", 1),
    achievement("d", 0.5, false),
  ]);
  expect(sorted.map((a) => a.id)).toEqual(["c", "b", "a"]);
});

it("has empty slots to fill out the first row, and one to add more", () => {
  expect([0, 1, 3, 4, 10, HALL_OF_FAME_SLOTS - 1, HALL_OF_FAME_SLOTS].map(emptySlots)).toEqual([
    4, 3, 1, 1, 1, 1, 0,
  ]);
});

describe("HallOfFame", () => {
  const halo = title("2", "Halo");

  it("adds at the end, once, and removes", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    await hall.add(halo, achievement("a", 1));
    await hall.add(halo, achievement("b", 2));
    const twice = await hall.add(halo, achievement("a", 1));
    expect(twice.map((e) => e.achievement.id)).toEqual(["a", "b"]);
    expect(twice[0]).toMatchObject({ titleId: "2", titleName: "Halo" });
    expect((await hall.remove("2", "a")).map((e) => e.achievement.id)).toEqual(["b"]);
    expect((await hall.entries()).map((e) => e.achievement.id)).toEqual(["b"]);
  });

  it("moves an entry to another place", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    for (const id of ["a", "b", "c", "d"]) await hall.add(halo, achievement(id, 1));
    const ids = (entries: { achievement: { id: string } }[]) =>
      entries.map((e) => e.achievement.id);
    expect(ids(await hall.move("2", "a", 2))).toEqual(["b", "c", "a", "d"]);
    expect(ids(await hall.move("2", "d", 0))).toEqual(["d", "b", "c", "a"]);
    expect(ids(await hall.move("2", "b", 99))).toEqual(["d", "c", "a", "b"]);
    expect(ids(await hall.move("2", "missing", 0))).toEqual(["d", "c", "a", "b"]);
    expect(ids(await hall.entries())).toEqual(["d", "c", "a", "b"]);
  });

  describe("a new order noted at once, in case a reload cuts off its save", () => {
    const notes = () => {
      const values = new Map<string, string>();
      return {
        values,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        removeItem: (key: string) => void values.delete(key),
      };
    };
    const ids = (entries: { achievement: { id: string } }[]) =>
      entries.map((e) => e.achievement.id);
    const filled = async (store: MemoryStore, kept: ReturnType<typeof notes>) => {
      const hall = new HallOfFame(store, "2535", kept);
      for (const id of ["a", "b", "c"]) await hall.add(halo, achievement(id, 1));
      return hall;
    };

    it("is used, and saved, if the save didn't happen", async () => {
      const store = new MemoryStore();
      const kept = notes();
      const hall = await filled(store, kept);
      const [a, b, c] = await hall.entries();
      if (!a || !b || !c) throw new Error("not filled");
      noteOrder("2535", [c, a, b], kept); // and then the page reloaded
      expect(ids(await new HallOfFame(store, "2535", kept).entries())).toEqual(["c", "a", "b"]);
      expect(ids(store.values.get(`${HALL_OF_FAME_KEY}2535`) as (typeof a)[])).toEqual([
        "c",
        "a",
        "b",
      ]);
      expect(kept.values.size).toBe(0); // saved now, so forgotten
    });

    it("is forgotten once saved, and quick moves save the newest order", async () => {
      const store = new MemoryStore();
      const kept = notes();
      const hall = await filled(store, kept);
      const [a, b, c] = await hall.entries();
      if (!a || !b || !c) throw new Error("not filled");
      noteOrder("2535", [b, a, c], kept);
      await hall.move("2", "b", 0);
      expect(kept.values.size).toBe(0);
      // Two quick moves, noted before either is saved: the first save takes in the second.
      noteOrder("2535", [a, b, c], kept);
      noteOrder("2535", [a, c, b], kept);
      await hall.move("2", "a", 0);
      expect(ids(store.values.get(`${HALL_OF_FAME_KEY}2535`) as (typeof a)[])).toEqual([
        "a",
        "c",
        "b",
      ]);
      await hall.move("2", "c", 1);
      expect(ids(await hall.entries())).toEqual(["a", "c", "b"]);
      expect(kept.values.size).toBe(0);
    });

    it("leaves out ones since removed, puts ones since added last, and skips a mangled note", async () => {
      const store = new MemoryStore();
      const kept = notes();
      const hall = await filled(store, kept);
      const [a, b, c] = await hall.entries();
      if (!a || !b || !c) throw new Error("not filled");
      noteOrder("2535", [c, b], kept);
      expect(ids(await hall.entries())).toEqual(["c", "b", "a"]);
      kept.values.set("hall-of-fame-order:2535", "{not json");
      expect(ids(await hall.entries())).toEqual(["c", "b", "a"]);
      // Another account's note isn't this one's.
      noteOrder("9999", [a, b, c], kept);
      expect(ids(await hall.entries())).toEqual(["c", "b", "a"]);
    });
  });

  it("is kept for each Xbox account separately", async () => {
    const store = new MemoryStore();
    await new HallOfFame(store, "2535").add(halo, achievement("a", 1));
    expect(await new HallOfFame(store, "9999").entries()).toEqual([]);
    expect(await store.keys()).toEqual([`${HALL_OF_FAME_KEY}2535`]);
  });

  it("only takes unlocked achievements", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    await expect(hall.add(halo, achievement("a", 1, false))).rejects.toThrow("Only unlocked");
  });

  it("says when it's full", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    for (let i = 0; i < HALL_OF_FAME_SLOTS; i++) await hall.add(halo, achievement(String(i)));
    await expect(hall.add(halo, achievement("one more"))).rejects.toThrow(HallOfFameFullError);
    await expect(hall.add(halo, achievement("one more"))).rejects.toThrow(
      "Your hall of fame is full (50 achievements). Remove one first.",
    );
  });

  it("restores a backup after what's already there, skipping ones already in", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    await hall.add(halo, achievement("a", 1));
    const from = ["a", "b", "c"].map((id) => ({
      titleId: "2",
      titleName: "Halo",
      achievement: achievement(id),
    }));
    const { entries, added, left } = await hall.restore(from);
    expect(entries.map((e) => e.achievement.id)).toEqual(["a", "b", "c"]);
    expect([added, left]).toEqual([2, 0]);
    expect((await hall.entries()).map((e) => e.achievement.id)).toEqual(["a", "b", "c"]);
  });

  it("restores only what fits", async () => {
    const hall = new HallOfFame(new MemoryStore(), "2535");
    for (let i = 0; i < HALL_OF_FAME_SLOTS - 1; i++) await hall.add(halo, achievement(String(i)));
    const from = ["x", "y", "z"].map((id) => ({
      titleId: "2",
      titleName: "Halo",
      achievement: achievement(id),
    }));
    const { entries, added, left } = await hall.restore(from);
    expect([entries.length, added, left]).toEqual([HALL_OF_FAME_SLOTS, 1, 2]);
  });

  it("skips a mangled entry rather than losing the rest", async () => {
    const store = new MemoryStore();
    const good = { titleId: "2", titleName: "Halo", achievement: achievement("a") };
    await store.set(`${HALL_OF_FAME_KEY}2535`, [good, { titleId: 2 }, null, "nonsense"]);
    expect(await new HallOfFame(store, "2535").entries()).toEqual([good]);
    await store.set(`${HALL_OF_FAME_KEY}2535`, { not: "a list" });
    expect(await new HallOfFame(store, "2535").entries()).toEqual([]);
  });
});
