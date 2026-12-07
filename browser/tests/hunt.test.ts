import { describe, expect, it } from "vitest";
import {
  type AchievementGoal,
  achievementGoal,
  checkpointsOf,
  cleanGoals,
  type Goal,
  gameGoal,
  goalKey,
  HUNT_KEY,
  HUNT_SIZE,
  Hunt,
  HuntFullError,
  moved,
  noteHuntOrder,
  placeAmong,
  progressOf,
  storeGameGoal,
} from "../src/hunt";
import { MemoryStore } from "../src/storage";
import type { Achievement } from "../src/xbox/achievements";
import type { Title } from "../src/xbox/titles";

const NOW = Date.parse("2026-12-06T09:00:00Z");

const title = (titleId: string, name: string, current: number, total = 1000): Title => ({
  titleId,
  name,
  generation: "modern",
  currentAchievements: 0,
  totalAchievements: 0,
  currentGamerscore: current,
  totalGamerscore: total,
  progressPercentage: (100 * current) / total,
  lastPlayed: undefined,
  imageUrl: `https://store-images.s-microsoft.com/image/${titleId}`,
  isMythic: false,
  devices: [],
});

const achievement = (id: string, unlocked = false): Achievement => ({
  id,
  name: `Achievement ${id}`,
  description: "Do the thing",
  gamerscore: 50,
  isUnlocked: unlocked,
  unlockedAt: unlocked ? "2026-12-05T20:00:00Z" : undefined,
  isSecret: false,
  iconUrl: undefined,
  unlockedByPercent: 3.2,
});

const HALO = title("11", "Halo 3", 250);
const GEARS = title("12", "Gears of War", 1000);
const NASCAR = title("13", "NASCAR 09", 40);

it("keeps your goals in order, once each", async () => {
  const hunt = new Hunt(new MemoryStore(), "2535");
  expect(await hunt.goals()).toEqual([]);
  await hunt.add(gameGoal(HALO, NOW));
  await hunt.add(achievementGoal(NASCAR, achievement("3"), NOW));
  const goals = await hunt.add(gameGoal(HALO, NOW + 1)); // already in
  expect(goals.map(goalKey)).toEqual(["game/11", "achievement/13/3"]);
  expect(goals[0]).toEqual({
    kind: "game",
    titleId: "11",
    name: "Halo 3",
    imageUrl: "https://store-images.s-microsoft.com/image/11",
    addedAt: "2026-12-06T09:00:00.000Z",
  });

  expect((await hunt.move("achievement/13/3", 0)).map(goalKey)).toEqual([
    "achievement/13/3",
    "game/11",
  ]);
  expect((await hunt.remove("game/11")).map(goalKey)).toEqual(["achievement/13/3"]);
  expect((await hunt.goals()).map(goalKey)).toEqual(["achievement/13/3"]);
});

it("is kept for each Xbox account", async () => {
  const store = new MemoryStore();
  await new Hunt(store, "2535").add(gameGoal(HALO, NOW));
  expect(await new Hunt(store, "9999").goals()).toEqual([]);
});

it("has a limit", async () => {
  const store = new MemoryStore();
  const hunt = new Hunt(store, "2535");
  const full = Array.from({ length: HUNT_SIZE }, (_, i) =>
    gameGoal(title(String(100 + i), "G", 0), NOW),
  );
  await store.set("hunt:2535", full);
  await expect(hunt.add(gameGoal(HALO, NOW))).rejects.toThrow(HuntFullError);
  await expect(hunt.add(gameGoal(HALO, NOW))).rejects.toThrow("Your hunt is full (100 goals).");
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
  const [halo, gears, nascar] = [gameGoal(HALO, NOW), gameGoal(GEARS, NOW), gameGoal(NASCAR, NOW)];
  const filled = async (store: MemoryStore, kept: ReturnType<typeof notes>) => {
    const hunt = new Hunt(store, "2535", kept);
    for (const goal of [halo, gears, nascar]) await hunt.add(goal);
    return hunt;
  };
  const saved = (store: MemoryStore) =>
    (store.values.get(`${HUNT_KEY}2535`) as Goal[]).map(goalKey);

  it("is used, and saved, if the save didn't happen", async () => {
    const store = new MemoryStore();
    const kept = notes();
    await filled(store, kept);
    noteHuntOrder("2535", [nascar, halo, gears], kept); // and then the page reloaded
    const goals = await new Hunt(store, "2535", kept).goals();
    expect(goals.map(goalKey)).toEqual(["game/13", "game/11", "game/12"]);
    expect(saved(store)).toEqual(["game/13", "game/11", "game/12"]);
    expect(kept.values.size).toBe(0); // saved now, so forgotten
  });

  it("is forgotten once saved, and quick moves save the newest order", async () => {
    const store = new MemoryStore();
    const kept = notes();
    const hunt = await filled(store, kept);
    noteHuntOrder("2535", [gears, halo, nascar], kept);
    await hunt.move("game/12", 0);
    expect(kept.values.size).toBe(0);
    // Two quick moves, noted before either is saved: the first save takes in the second.
    noteHuntOrder("2535", [halo, gears, nascar], kept);
    noteHuntOrder("2535", [halo, nascar, gears], kept);
    await hunt.move("game/11", 0);
    expect(saved(store)).toEqual(["game/11", "game/13", "game/12"]);
    await hunt.move("game/13", 1);
    expect((await hunt.goals()).map(goalKey)).toEqual(["game/11", "game/13", "game/12"]);
    expect(kept.values.size).toBe(0);
  });

  it("leaves out ones since removed, puts ones since added last, and skips a mangled note", async () => {
    const store = new MemoryStore();
    const kept = notes();
    const hunt = await filled(store, kept);
    noteHuntOrder("2535", [nascar, gears], kept);
    expect((await hunt.goals()).map(goalKey)).toEqual(["game/13", "game/12", "game/11"]);
    kept.values.set("hunt-order:2535", "{not json");
    expect((await hunt.goals()).map(goalKey)).toEqual(["game/13", "game/12", "game/11"]);
    // Another account's note isn't this one's.
    noteHuntOrder("9999", [halo, gears, nascar], kept);
    expect((await hunt.goals()).map(goalKey)).toEqual(["game/13", "game/12", "game/11"]);
  });
});

it("adds a backup's goals after yours, skipping ones it has", async () => {
  const hunt = new Hunt(new MemoryStore(), "2535");
  await hunt.add(gameGoal(HALO, NOW));
  const { goals, added, left } = await hunt.restore([gameGoal(NASCAR, NOW), gameGoal(HALO, NOW)]);
  expect(goals.map(goalKey)).toEqual(["game/11", "game/13"]);
  expect([added, left]).toEqual([1, 0]);
});

it("moves a goal anywhere, and leaves the list alone if it isn't there", () => {
  const goals = [gameGoal(HALO, NOW), gameGoal(GEARS, NOW), gameGoal(NASCAR, NOW)];
  expect(moved(goals, "game/11", 2).map(goalKey)).toEqual(["game/12", "game/13", "game/11"]);
  expect(moved(goals, "game/13", -4).map(goalKey)).toEqual(["game/13", "game/11", "game/12"]);
  expect(moved(goals, "game/99", 0)).toBe(goals);
});

it("finds where to move a goal among the ones still being hunted", () => {
  // Gears of War is finished, so it's not among them.
  const goals = [gameGoal(HALO, NOW), gameGoal(GEARS, NOW), gameGoal(NASCAR, NOW)];
  const active = ["game/11", "game/13"];
  const to = placeAmong(goals, active, 0);
  expect(to).toBe(0);
  expect(moved(goals, "game/13", to as number).map(goalKey)).toEqual([
    "game/13",
    "game/11",
    "game/12",
  ]);
  expect(placeAmong(goals, active, 1)).toBe(2);
  expect(placeAmong(goals, active, 2)).toBeUndefined();
});

it("works out progress from your latest Xbox data, not from ticks", () => {
  const goals: Goal[] = [
    gameGoal(HALO, NOW),
    gameGoal(GEARS, NOW),
    achievementGoal(NASCAR, achievement("1"), NOW),
    achievementGoal(NASCAR, achievement("2"), NOW),
    achievementGoal(GEARS, achievement("5"), NOW),
    gameGoal(title("99", "Starfield", 0), NOW),
  ];
  // NASCAR's list says 1 is now unlocked; 2 still isn't. Gears's isn't loaded, but the game is complete.
  const lists = new Map([["13", [achievement("1", true), achievement("2")]]]);
  const progress = progressOf(goals, [HALO, GEARS, NASCAR], lists);
  expect(progress.map((p) => [p.key, p.done])).toEqual([
    ["game/11", false],
    ["game/12", true],
    ["achievement/13/1", true],
    ["achievement/13/2", false],
    ["achievement/12/5", true],
    ["game/99", false], // not in your history: not started
  ]);
  const unlocked = progress[2] as Extract<(typeof progress)[number], { kind: "achievement" }>;
  expect(unlocked.achievement.unlockedAt).toBe("2026-12-05T20:00:00Z");
  expect(progress[5]?.title).toBeUndefined();
  // Without NASCAR's list, the copy kept with the goal is used.
  expect(progressOf(goals, [HALO, GEARS, NASCAR], new Map())[2]?.done).toBe(false);
});

it("cleans up a mangled or doctored copy", () => {
  const good = achievementGoal(NASCAR, achievement("1"), NOW);
  expect(cleanGoals(null)).toEqual([]);
  expect(cleanGoals({ kind: "game" })).toEqual([]);
  const cleaned = cleanGoals([
    good,
    good, // twice
    { kind: "game", titleId: "__proto__", name: "x" },
    { kind: "game", titleId: "11" }, // no name
    {
      kind: "game",
      titleId: "11",
      name: "Halo 3",
      imageUrl: "javascript:alert(1)",
      addedAt: "soon",
    },
    { kind: "achievement", titleId: "13", titleName: "NASCAR 09", achievement: { id: 4 } },
    { kind: "boss", titleId: "11" },
  ]);
  expect(cleaned).toEqual([
    good,
    {
      kind: "game",
      titleId: "11",
      name: "Halo 3",
      imageUrl: undefined,
      addedAt: "1970-01-01T00:00:00.000Z",
    },
  ]);
  expect((cleaned[0] as AchievementGoal).achievement).toEqual(achievement("1"));
});

it("finds a Store game you've played under another version's title ID, by its name", () => {
  // Added from the Store's PC listing; played on a console, which has its own title ID.
  const store = storeGameGoal(
    "500",
    { productId: "9AAAAAAAAAA1", name: "FAR CRY 4", imageUrl: undefined },
    NOW,
  );
  const played = title("12", "Far Cry® 4", 1000);
  const [progress] = progressOf([store], [played], new Map());
  expect(progress?.title).toBe(played);
  expect(progress?.done).toBe(true);
  // Games added from your history are only ever matched by their own title ID.
  const yours = { ...gameGoal(title("501", "Far Cry 4", 0), NOW) };
  expect(progressOf([yours], [played], new Map())[0]?.title).toBeUndefined();
});

it("counts the checkpoints passed in a game, and how far off the next one is", () => {
  expect(checkpointsOf(0, 1000)).toEqual({ passed: 0, next: { percent: 25, gamerscore: 250 } });
  expect(checkpointsOf(250, 1000)).toEqual({ passed: 1, next: { percent: 50, gamerscore: 250 } });
  expect(checkpointsOf(510, 1000)).toEqual({ passed: 2, next: { percent: 75, gamerscore: 240 } });
  expect(checkpointsOf(750, 1000)).toEqual({ passed: 3, next: undefined });
  // Uneven totals: a checkpoint is passed only once you're at or over it.
  expect(checkpointsOf(16, 65).next).toEqual({ percent: 25, gamerscore: 1 });
  expect(checkpointsOf(0, 0)).toEqual({ passed: 0, next: undefined });
});
