import { describe, expect, it } from "vitest";
import {
  BACKUP_VERSION,
  backupFileName,
  makeBackup,
  NOT_A_BACKUP,
  readBackup,
} from "../src/backup";
import type { Goal } from "../src/hunt";
import type { JournalEntry } from "../src/journal";
import type { GameAchievement } from "../src/profile";
import type { Tags } from "../src/tags";
import { restoredMessage } from "../src/ui/SettingsPage";

const NOW = Date.parse("2026-12-04T09:30:00Z");
const ENTRY: GameAchievement = {
  titleId: "11",
  titleName: "Halo 3",
  achievement: {
    id: "1",
    name: "Legend",
    description: "Beat it",
    gamerscore: 50,
    isUnlocked: true,
    unlockedAt: "2012-03-23T00:00:00Z",
    isSecret: false,
    iconUrl: "https://images-eds-ssl.xboxlive.com/x",
    unlockedByPercent: 0.4,
  },
};
const SETTINGS = { alwaysShowSecrets: true, firstXbox: "2007-10" };
const TAGS: Tags = { "11": { "1": ["multiplayer"], "2": ["coop", "missable"] } };
const HUNT: Goal[] = [
  {
    kind: "game",
    titleId: "11",
    name: "Halo 3",
    imageUrl: "https://store-images.s-microsoft.com/image/x",
    addedAt: "2026-12-01T09:00:00.000Z",
  },
  {
    kind: "achievement",
    titleId: "12",
    titleName: "NASCAR 09",
    achievement: { ...ENTRY.achievement, id: "3", isUnlocked: false, unlockedAt: undefined },
    addedAt: "2026-12-02T09:00:00.000Z",
  },
];

const JOURNAL: JournalEntry[] = [
  { kind: "finished", key: "game/1", name: "Halo Infinite", at: "2026-12-03T09:00:00.000Z" },
];

it("reads back what it writes", () => {
  const backup = makeBackup("2535", "Tester", SETTINGS, [ENTRY], TAGS, HUNT, JOURNAL, NOW);
  expect(readBackup(JSON.stringify(backup))).toEqual({ backup, skipped: 0 });
  expect(backup.exportedAt).toBe("2026-12-04T09:30:00.000Z");
});

it("reads the retired Python app's backups", () => {
  // As written by the retired Python app's `export-backup` command.
  const fromCurrentApp = {
    format: "achievement-world-backup",
    version: 1,
    exportedAt: "2026-12-04T09:30:00Z",
    xuid: "2535",
    gamertag: "Tester",
    settings: { alwaysShowSecrets: false, firstXbox: "2007-10" },
    hallOfFame: [
      { ...ENTRY, achievement: { ...ENTRY.achievement, iconUrl: undefined } },
      {
        titleId: "12",
        titleName: "NASCAR 09",
        achievement: {
          id: "2",
          name: "Rookie",
          description: "Start",
          gamerscore: 10,
          isUnlocked: true,
          isSecret: true,
        },
      },
    ],
  };
  const { backup, skipped } = readBackup(JSON.stringify(fromCurrentApp));
  expect(skipped).toBe(0);
  expect(backup.settings).toEqual({ alwaysShowSecrets: false, firstXbox: "2007-10" });
  expect(backup.tags).toEqual({}); // from before tags
  expect(backup.hunt).toEqual([]); // and before hunts
  expect(backup.hallOfFame[1]?.achievement).toEqual({
    id: "2",
    name: "Rookie",
    description: "Start",
    gamerscore: 10,
    isUnlocked: true,
    unlockedAt: undefined,
    isSecret: true,
    iconUrl: undefined,
    unlockedByPercent: undefined,
  });
});

describe("a file that isn't a good backup", () => {
  const backup = makeBackup("2535", "Tester", SETTINGS, [ENTRY], TAGS, HUNT, JOURNAL, NOW);

  it("is turned away, plainly", () => {
    for (const text of ["not json", "[]", "null", '{"format":"something-else","xuid":"1"}'])
      expect(() => readBackup(text)).toThrow(NOT_A_BACKUP);
    expect(() => readBackup(JSON.stringify({ ...backup, xuid: "" }))).toThrow(NOT_A_BACKUP);
    expect(() => readBackup(JSON.stringify({ ...backup, version: BACKUP_VERSION + 1 }))).toThrow(
      "newer version",
    );
  });

  it("has its mangled entries left out, and counted", () => {
    const mangled = {
      ...backup,
      settings: { alwaysShowSecrets: "yes" },
      hallOfFame: [ENTRY, { titleId: 11 }, null, "nonsense"],
      tags: { "11": { "1": ["multiplayer", "speedrun", 7], "2": "coop", "3": [] }, "12": null },
      hunt: [HUNT[0], { kind: "game", titleId: "__proto__", name: "x" }, { kind: "boss" }, HUNT[0]],
      journal: [JOURNAL[0], { kind: "finished", key: "../x", name: "x", at: "soon" }, 7],
    };
    const { backup: read, skipped } = readBackup(JSON.stringify(mangled));
    expect(read.tags).toEqual({ "11": { "1": ["multiplayer"] } });
    expect(read.hallOfFame).toEqual([ENTRY]);
    expect(read.hunt).toEqual([HUNT[0]]); // and only once
    expect(read.journal).toEqual(JOURNAL);
    expect(skipped).toBe(3);
    expect(read.settings).toEqual({ alwaysShowSecrets: false, firstXbox: "" });
  });

  it("can't sneak in odd values", () => {
    const odd = {
      ...backup,
      hallOfFame: [
        {
          ...ENTRY,
          achievement: {
            ...ENTRY.achievement,
            iconUrl: "javascript:alert(1)",
            gamerscore: -5,
            unlockedAt: "whenever",
            unlockedByPercent: "lots",
            isUnlocked: false,
          },
        },
      ],
    };
    const [entry] = readBackup(JSON.stringify(odd)).backup.hallOfFame;
    expect(entry?.achievement).toMatchObject({
      iconUrl: undefined,
      gamerscore: 0,
      unlockedAt: undefined,
      unlockedByPercent: undefined,
      isUnlocked: true,
    });
  });
});

it("names the file after you and the day", () => {
  expect(backupFileName("Major Nelson", NOW)).toBe(
    "achievement-world-backup-Major-Nelson-2026-12-04.json",
  );
  expect(backupFileName("", NOW)).toBe("achievement-world-backup-xbox-2026-12-04.json");
});

it("says what restoring did", () => {
  const restored = (added: number, left = 0, tagged = 0, hunted = 0) => ({
    settings: SETTINGS,
    hallOfFame: [],
    added,
    left,
    tags: {},
    tagged,
    hunt: [],
    hunted,
  });
  expect(restoredMessage(restored(8), 8, 0)).toBe(
    "Restored your settings and added 8 achievements to your hall of fame.",
  );
  expect(restoredMessage(restored(0), 3, 0)).toBe(
    "Restored your settings. Your hall of fame already had everything in the backup.",
  );
  expect(restoredMessage(restored(0), 0, 0)).toBe("Restored your settings.");
  expect(restoredMessage(restored(0, 0, 3), 0, 0)).toBe(
    "Restored your settings. Added tags to 3 achievements.",
  );
  expect(restoredMessage(restored(0, 0, 0, 1), 0, 0)).toBe(
    "Restored your settings. Added 1 goal to your hunt.",
  );
  expect(restoredMessage(restored(1, 2), 3, 1)).toBe(
    "Restored your settings and added 1 achievement to your hall of fame. 2 achievements didn't fit: your hall of fame is full. 1 achievement in the file couldn't be read, so was left out.",
  );
});
