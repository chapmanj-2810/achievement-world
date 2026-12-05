import { expect, it } from "vitest";
import { MemoryStore } from "../src/storage";
import {
  cleanTags,
  countTagged,
  countTaggedIn,
  loadTags,
  mergeTags,
  saveTags,
  type Tags,
  tagsOf,
  withTag,
} from "../src/tags";
import { matchesTagFilter, summary } from "../src/ui/GamePage";

it("switches tags on and off, keeping them in order", () => {
  let tags: Tags = {};
  tags = withTag(tags, "11", "1", "dlc", true);
  tags = withTag(tags, "11", "1", "missable", true);
  tags = withTag(tags, "11", "1", "multiplayer", true);
  tags = withTag(tags, "11", "1", "multiplayer", true); // already on
  expect(tagsOf(tags, "11", "1")).toEqual(["multiplayer", "missable", "dlc"]);
  tags = withTag(tags, "11", "2", "coop", true);
  expect(countTagged(tags)).toBe(2);
  // Per game, for its card: achievements with any tag, however many tags each has.
  expect(countTaggedIn(tags, "11")).toBe(2);
  expect(countTaggedIn(tags, "12")).toBe(0);

  tags = withTag(tags, "11", "1", "multiplayer", false);
  tags = withTag(tags, "11", "1", "missable", false);
  tags = withTag(tags, "11", "1", "dlc", false);
  expect(tags).toEqual({ "11": { "2": ["coop"] } }); // nothing left on "1"
  tags = withTag(tags, "11", "2", "coop", false);
  expect(tags).toEqual({});
  expect(tagsOf(tags, "99", "1")).toEqual([]);
});

it("doesn't change the tags it was given", () => {
  const before: Tags = { "11": { "1": ["coop"] } };
  withTag(before, "11", "1", "missable", true);
  withTag(before, "11", "1", "coop", false);
  expect(before).toEqual({ "11": { "1": ["coop"] } });
});

it("keeps only known tags from a mangled copy", () => {
  expect(cleanTags(null)).toEqual({});
  expect(cleanTags([])).toEqual({});
  expect(
    cleanTags({
      "11": { "1": ["missable", "coop", "coop", "other"], "2": ["nope"], "3": "coop" },
      "12": [],
      "13": { "1": [] },
    }),
  ).toEqual({ "11": { "1": ["coop", "missable"] } });
});

it("can't be used to reach JavaScript's own workings", () => {
  const doctored = JSON.parse(
    '{"__proto__": {"polluted": ["coop"]}, "11": {"__proto__": ["coop"], "constructor": ["coop"]}}',
  );
  expect(cleanTags(doctored)).toEqual({});
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it("adds a backup's tags to yours without taking any away", () => {
  const mine: Tags = { "11": { "1": ["coop"] } };
  const theirs: Tags = {
    "11": { "1": ["coop", "missable"], "2": ["coop"] },
    "12": { "1": ["coop"] },
  };
  const { tags, added } = mergeTags(mine, theirs);
  expect(tags).toEqual({
    "11": { "1": ["coop", "missable"], "2": ["coop"] },
    "12": { "1": ["coop"] },
  });
  expect(added).toBe(3);
  expect(mergeTags(tags, theirs).added).toBe(0);
});

it("saves and loads them", async () => {
  const store = new MemoryStore();
  expect(await loadTags(store)).toEqual({});
  await saveTags(store, { "11": { "1": ["missable"] } });
  expect(await loadTags(store)).toEqual({ "11": { "1": ["missable"] } });
});

it("hides achievements with any tag you've chosen to hide", () => {
  expect(matchesTagFilter([], [])).toBe(true);
  expect(matchesTagFilter(["multiplayer"], [])).toBe(true);
  expect(matchesTagFilter([], ["multiplayer", "dlc"])).toBe(true);
  expect(matchesTagFilter(["missable", "coop"], ["multiplayer", "dlc"])).toBe(true);
  expect(matchesTagFilter(["multiplayer"], ["multiplayer", "dlc"])).toBe(false);
  expect(matchesTagFilter(["missable", "dlc"], ["multiplayer", "dlc"])).toBe(false);
});

it("says what's on show", () => {
  expect(summary(12, "all", [])).toBe("12 achievements");
  expect(summary(1, "locked", [])).toBe("1 locked achievement");
  expect(summary(2, "locked", ["dlc"])).toBe("2 locked achievements, hiding DLC");
  expect(summary(5, "unlocked", ["multiplayer", "dlc"])).toBe(
    "5 unlocked achievements, hiding Multiplayer and DLC",
  );
  expect(summary(0, "all", ["multiplayer", "coop", "dlc"])).toBe(
    "0 achievements, hiding Multiplayer, Offline Co-op and DLC",
  );
});
