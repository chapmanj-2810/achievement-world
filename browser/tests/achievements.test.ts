import { describe, expect, it } from "vitest";
import { sortAchievements } from "../src/ui/GamePage";
import {
  type Achievement,
  formatPercent,
  fromLegacy,
  fromModern,
  parseTitleDetails,
  type RawLegacy,
  rarity,
  sortForDisplay,
} from "../src/xbox/achievements";

const modern = (overrides: Record<string, unknown> = {}) =>
  fromModern({
    id: "1",
    name: "Finish the fight",
    description: "You finished the fight.",
    lockedDescription: "Finish the fight.",
    progressState: "Achieved",
    progression: { timeUnlocked: "2026-11-30T21:00:00Z" },
    rewards: [
      { type: "Gamerscore", value: "50" },
      { type: "Art", value: "x" },
    ],
    mediaAssets: [{ type: "Icon", url: "https://images-eds-ssl.xboxlive.com/image?url=icon" }],
    isSecret: false,
    rarity: { currentPercentage: 4.1 },
    ...overrides,
  });

describe("modern achievements", () => {
  it("reads an unlocked achievement", () => {
    expect(modern()).toEqual({
      id: "1",
      name: "Finish the fight",
      description: "You finished the fight.",
      gamerscore: 50,
      isUnlocked: true,
      unlockedAt: "2026-11-30T21:00:00Z",
      isSecret: false,
      iconUrl: "https://images-eds-ssl.xboxlive.com/image?url=icon",
      unlockedByPercent: 4.1,
    });
  });

  it("shows how to unlock a locked one", () => {
    const locked = modern({ progressState: "NotStarted", progression: { timeUnlocked: null } });
    expect(locked).toMatchObject({
      isUnlocked: false,
      unlockedAt: undefined,
      description: "Finish the fight.",
    });
  });

  it("keeps a locked secret's real description, for the page to hide", () => {
    const secret = modern({
      progressState: "NotStarted",
      isSecret: true,
      lockedDescription: "This is a secret achievement.",
    });
    expect(secret.description).toBe("You finished the fight.");
  });

  it("knows a placeholder unlock date means 'unknown'", () => {
    expect(modern({ progression: { timeUnlocked: "1753-01-01T00:00:00Z" } })).toMatchObject({
      isUnlocked: true,
      unlockedAt: undefined,
    });
  });

  it("copes with missing extras", () => {
    const bare = fromModern({ id: "2", name: "x", progressState: "InProgress" });
    expect(bare).toMatchObject({ gamerscore: 0, iconUrl: undefined, unlockedByPercent: undefined });
  });
});

describe("Xbox 360 achievements", () => {
  const raw: RawLegacy = {
    id: 7,
    titleId: 1161889913,
    name: "Rookie",
    description: "Won a race.",
    lockedDescription: "Win a race.",
    gamerscore: 10,
    imageId: 255,
    rarity: { currentPercentage: 0.004 },
  };

  it("is unlocked when it's in your list of unlocks", () => {
    expect(fromLegacy(raw, { ...raw, timeUnlocked: "2009-06-01T12:00:00Z" })).toEqual({
      id: "7",
      name: "Rookie",
      description: "Won a race.",
      gamerscore: 10,
      isUnlocked: true,
      unlockedAt: "2009-06-01T12:00:00Z",
      isSecret: false,
      iconUrl: "https://image-ssl.xboxlive.com/global/t.45410879/ach/0/ff",
      unlockedByPercent: 0.004,
    });
  });

  it("is locked otherwise", () => {
    expect(fromLegacy(raw, undefined)).toMatchObject({
      isUnlocked: false,
      unlockedAt: undefined,
      description: "Win a race.",
    });
  });
});

describe("rarity", () => {
  const at = (unlockedByPercent: number | undefined) => ({ unlockedByPercent }) as Achievement;

  it("uses Xbox's 10% for rare and our 1% for ultra rare", () => {
    expect(rarity(at(10))).toBe("common");
    expect(rarity(at(9.9))).toBe("rare");
    expect(rarity(at(0.99))).toBe("ultra-rare");
    expect(rarity(at(undefined))).toBeUndefined();
  });

  it("formats percentages readably", () => {
    expect(formatPercent(41.44)).toBe("41.4%");
    expect(formatPercent(0.347)).toBe("0.35%");
    expect(formatPercent(0.004)).toBe("under 0.01%");
  });
});

describe("ordering", () => {
  const a = (id: string, overrides: Partial<Achievement>): Achievement => ({
    id,
    name: id,
    description: "",
    gamerscore: 10,
    isUnlocked: false,
    unlockedAt: undefined,
    isSecret: false,
    iconUrl: undefined,
    unlockedByPercent: undefined,
    ...overrides,
  });
  const list = [
    a("locked-common", { unlockedByPercent: 60 }),
    a("old", { isUnlocked: true, unlockedAt: "2010-01-01T00:00:00Z", unlockedByPercent: 20 }),
    a("undated", { isUnlocked: true, unlockedByPercent: 0.5 }),
    a("new", { isUnlocked: true, unlockedAt: "2026-01-01T00:00:00Z" }),
    a("locked-rare", { unlockedByPercent: 3 }),
  ];
  const ids = (achievements: Achievement[]) => achievements.map((x) => x.id);

  it("shows unlocked ones first, newest first, then locked in game order", () => {
    expect(ids(sortForDisplay(list))).toEqual([
      "new",
      "old",
      "undated",
      "locked-common",
      "locked-rare",
    ]);
  });

  it("sorts by rarity either way, with unknown rarity last", () => {
    expect(ids(sortAchievements(list, "rarest"))).toEqual([
      "undated",
      "locked-rare",
      "old",
      "locked-common",
      "new",
    ]);
    expect(ids(sortAchievements(list, "common"))).toEqual([
      "locked-common",
      "old",
      "locked-rare",
      "undated",
      "new",
    ]);
  });
});

describe("store details", () => {
  const details = (detail: Record<string, unknown>, name = "Halo 3") =>
    parseTitleDetails({
      titles: [
        {
          name,
          detail,
          images: [
            { type: "BoxArt", url: "http://store-images.s-microsoft.com/image/box" },
            { type: "Screenshot", url: "http://store-images.s-microsoft.com/image/shot" },
          ],
        },
      ],
    });

  it("takes the short description and the first screenshot", () => {
    expect(
      details({ shortDescription: "Finish the fight as Master Chief.", description: "Long." }),
    ).toEqual({
      description: "Finish the fight as Master Chief.",
      screenshotUrl: "http://store-images.s-microsoft.com/image/shot",
    });
  });

  it("skips placeholder text and store boilerplate", () => {
    expect(details({ shortDescription: "Microsoft Game Studios" }).description).toBeUndefined();
    expect(details({ shortDescription: "halo 3" }).description).toBeUndefined();
    expect(
      details({
        description:
          "The Games on Demand version supports English. Fight for the survival of humanity.\nMore.",
      }).description,
    ).toBe("Fight for the survival of humanity.");
  });

  it("cuts a long description at a sentence end", () => {
    const sentence = "This sentence is exactly fifty characters long ok. ";
    const description = details({ description: sentence.repeat(10) }).description ?? "";
    expect(description.length).toBeLessThanOrEqual(400);
    expect(description.endsWith("ok.")).toBe(true);
  });

  it("has nothing for a game without a listing", () => {
    expect(parseTitleDetails({ titles: [] })).toEqual({
      description: undefined,
      screenshotUrl: undefined,
    });
  });
});
