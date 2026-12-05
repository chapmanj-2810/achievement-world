import { describe, expect, test } from "vitest";
import { atNewAddress, hasOwnData, isOldAddress } from "../src/moved";
import { MemoryStore } from "../src/storage";

describe("the move to achievementworld.app", () => {
  test("only the old live address counts as old, not the preview or the new one", () => {
    expect(isOldAddress("achievement-world.pages.dev")).toBe(true);
    expect(isOldAddress("preview.achievement-world.pages.dev")).toBe(false);
    expect(isOldAddress("achievementworld.app")).toBe(false);
    expect(isOldAddress("localhost")).toBe(false);
  });

  test("goes to the same page at the new address, without a sign-in code", () => {
    expect(atNewAddress({ pathname: "/games/123", hash: "" })).toBe(
      "https://achievementworld.app/games/123",
    );
    expect(atNewAddress({ pathname: "/", hash: "#x" })).toBe("https://achievementworld.app/#x");
  });

  test("tags, settings and the hall of fame are your own; Xbox data isn't", async () => {
    const store = new MemoryStore();
    await store.set("xbox-credentials", {});
    await store.set("overview", {});
    await store.set("achievements:1", []);
    expect(await hasOwnData(store)).toBe(false);
    for (const key of [
      "achievement-tags",
      "settings",
      "hall-of-fame:2535",
      "hall-of-fame-order:2535",
    ]) {
      const one = new MemoryStore();
      await one.set(key, {});
      expect(await hasOwnData(one)).toBe(true);
    }
  });
});
