import { expect, it } from "vitest";
import {
  cleanSettings,
  DEFAULT_SETTINGS,
  loadSettings,
  monthInput,
  parseMonth,
  SETTINGS_KEY,
  saveSettings,
} from "../src/settings";
import { MemoryStore } from "../src/storage";

it("reads a month", () => {
  expect(parseMonth("2007-10")).toBe(Date.UTC(2007, 9, 1));
  expect(parseMonth(" 2007-10 ")).toBe(Date.UTC(2007, 9, 1));
  expect([parseMonth("2007-13"), parseMonth(""), parseMonth("Oct 2007")]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  expect(monthInput(Date.UTC(2007, 9, 15))).toBe("2007-10");
});

it("starts with the defaults, and keeps what you save", async () => {
  const store = new MemoryStore();
  expect(await loadSettings(store)).toEqual(DEFAULT_SETTINGS);
  await saveSettings(store, { alwaysShowSecrets: true, firstXbox: "2007-10" });
  expect(await loadSettings(store)).toEqual({ alwaysShowSecrets: true, firstXbox: "2007-10" });
});

it("ignores anything it doesn't recognise, rather than breaking", async () => {
  const store = new MemoryStore();
  await store.set(SETTINGS_KEY, { alwaysShowSecrets: "yes", firstXbox: "last year", other: 1 });
  expect(await loadSettings(store)).toEqual(DEFAULT_SETTINGS);
  expect(cleanSettings(null)).toEqual(DEFAULT_SETTINGS);
  expect(cleanSettings({ firstXbox: " 2007-10 " }).firstXbox).toBe("2007-10");
});
