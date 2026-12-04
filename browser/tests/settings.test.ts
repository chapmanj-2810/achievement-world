import { expect, it } from "vitest";
import {
  cleanSettings,
  DEFAULT_SETTINGS,
  firstXboxMonth,
  firstXboxYears,
  loadSettings,
  MONTH_NAMES,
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

it("offers every month since the first Xbox", () => {
  const now = Date.UTC(2026, 11, 4);
  expect(MONTH_NAMES[0]).toBe("January");
  expect(MONTH_NAMES[11]).toBe("December");
  const years = firstXboxYears(now);
  expect([years[0], years.at(-1), years.length]).toEqual([2026, 2001, 26]);
});

it("reads the first Xbox from its two dropdowns", () => {
  const now = Date.UTC(2026, 11, 4);
  expect(firstXboxMonth("10", "2007", now)).toEqual({ value: "2007-10" });
  expect(firstXboxMonth("", "", now)).toEqual({ value: "" });
  expect(firstXboxMonth("11", "2001", now)).toEqual({ value: "2001-11" });
  expect(firstXboxMonth("12", "2026", now)).toEqual({ value: "2026-12" });
  expect(firstXboxMonth("10", "", now)).toEqual({
    problem: "Choose a month and a year, or leave both blank.",
  });
  expect(firstXboxMonth("", "2007", now)).toEqual({
    problem: "Choose a month and a year, or leave both blank.",
  });
  expect(firstXboxMonth("10", "2001", now)).toEqual({
    problem: "The first Xbox came out in November 2001.",
  });
  expect(firstXboxMonth("1", "2027", now)).toEqual({ problem: "That month hasn't happened yet." });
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
