import { describe, expect, it } from "vitest";
import { countText, type GameFilters, NO_FILTERS, showGames } from "../src/games";
import {
  art,
  isCompleted,
  legacyMarketplaceImage,
  parseTitleHistory,
  playOn,
  type Title,
} from "../src/xbox/titles";
import { rawTitle, TITLE_HISTORY } from "./fakes";

describe("parseTitleHistory", () => {
  const [halo, nascar, ...rest] = parseTitleHistory(TITLE_HISTORY);

  it("keeps games, in Xbox's order, and leaves out apps", () => {
    expect([halo?.name, nascar?.name]).toEqual(["Halo Infinite", "NASCAR 09"]);
    expect(rest).toEqual([]);
  });

  it("reads a modern game", () => {
    expect(halo).toEqual({
      titleId: "1915865634",
      name: "Halo Infinite",
      generation: "modern",
      currentAchievements: 10,
      totalAchievements: 0,
      currentGamerscore: 250,
      totalGamerscore: 1000,
      progressPercentage: 25,
      lastPlayed: "2026-12-01T20:00:00Z",
      imageUrl: "http://store-images.s-microsoft.com/image/apps.1.2",
      isMythic: false,
      devices: ["XboxOne", "XboxSeries", "PC"], // every product's devices, once each
    });
  });

  it("gives an Xbox 360 game without art its Marketplace box art", () => {
    expect(nascar?.generation).toBe("xbox360");
    expect(nascar?.imageUrl).toBe(
      "http://download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/boxartlg.jpg",
    );
  });

  it("merges in the devices of every store product", () => {
    const [mcc] = parseTitleHistory({
      titles: [
        rawTitle({ devices: ["PC"], productIdsWithDeviceTypes: [{ devices: ["XboxSeries"] }] }),
      ],
    });
    expect(mcc && playOn(mcc)).toBe("series");
  });

  it("copes with an empty history", () => {
    expect(parseTitleHistory({})).toEqual([]);
  });
});

it("Marketplace images are found by the title ID in hex", () => {
  expect(legacyMarketplaceImage("1161889913", "background.jpg")).toBe(
    "http://download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/background.jpg",
  );
});

describe("art", () => {
  it("asks the Microsoft Store for a sized copy, securely", () => {
    expect(art("http://store-images.s-microsoft.com/image/apps.1.2", 480)).toBe(
      "https://store-images.s-microsoft.com/image/apps.1.2?w=480",
    );
  });

  it("leaves store art that already has options alone, apart from https", () => {
    expect(art("http://store-images.s-microsoft.com/image/a?w=100", 480)).toBe(
      "https://store-images.s-microsoft.com/image/a?w=100",
    );
    expect(art("http://store-images.microsoft.com/image/a", 480)).toBe(
      "https://store-images.microsoft.com/image/a",
    );
  });

  it("uses the secure twin of Xbox's image server", () => {
    expect(art("http://images-eds.xboxlive.com/image?url=abc", 480)).toBe(
      "https://images-eds-ssl.xboxlive.com/image?url=abc",
    );
  });

  it("shows Xbox 360 Marketplace art through the relay", () => {
    expect(art(legacyMarketplaceImage("1161889913", "boxartlg.jpg"), 480)).toBe(
      "/relay/download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/boxartlg.jpg",
    );
  });

  it("has nothing to show without an image", () => {
    expect(art(undefined, 480)).toBeUndefined();
  });
});

it("plays on: Series X|S (including Xbox One), Xbox 360 only, PC or unknown", () => {
  expect(playOn({ devices: ["Xbox360", "XboxOne"] })).toBe("series");
  expect(playOn({ devices: ["Xbox360"] })).toBe("xbox360");
  expect(playOn({ devices: ["PC", "Mobile"] })).toBe("pc");
  expect(playOn({ devices: [] })).toBe("unknown");
});

function title(name: string, overrides: Partial<Title> = {}): Title {
  return {
    titleId: name,
    name,
    generation: "modern",
    currentAchievements: 0,
    totalAchievements: 0,
    currentGamerscore: 0,
    totalGamerscore: 1000,
    progressPercentage: 0,
    lastPlayed: undefined,
    imageUrl: undefined,
    isMythic: false,
    devices: ["XboxSeries"],
    ...overrides,
  };
}

it("a game is completed when every gamerscore point is earned", () => {
  expect(isCompleted(title("a", { currentGamerscore: 1000 }))).toBe(true);
  expect(isCompleted(title("a", { currentGamerscore: 990 }))).toBe(false);
  expect(isCompleted(title("a", { totalGamerscore: 0 }))).toBe(false);
});

describe("showGames", () => {
  const games = [
    title("Halo 3", {
      generation: "xbox360",
      devices: ["Xbox360", "XboxSeries"],
      progressPercentage: 60,
      currentGamerscore: 600,
    }),
    title("Gears of War", {
      generation: "xbox360",
      devices: ["Xbox360"],
      progressPercentage: 100,
      currentGamerscore: 1000,
      isMythic: true,
    }),
    title("Forza Horizon 5", { progressPercentage: 90, currentGamerscore: 900 }),
    title("Alan Wake", { devices: ["PC"], progressPercentage: 60, currentGamerscore: 600 }),
  ];
  const names = (filters: Partial<GameFilters>) =>
    showGames(games, { ...NO_FILTERS, ...filters }).map((t) => t.name);

  it("shows everything, in Xbox's order, with no filters", () => {
    expect(names({})).toEqual(["Halo 3", "Gears of War", "Forza Horizon 5", "Alan Wake"]);
  });

  it("searches names, ignoring case and spaces around", () => {
    expect(names({ search: "  HALO " })).toEqual(["Halo 3"]);
  });

  it("filters by platform and console", () => {
    expect(names({ generation: ["xbox360"] })).toEqual(["Halo 3", "Gears of War"]);
    expect(names({ playOn: ["xbox360"] })).toEqual(["Gears of War"]);
    expect(names({ playOn: ["series", "pc"] })).toEqual(["Halo 3", "Forza Horizon 5", "Alan Wake"]);
  });

  it("ticking every choice is the same as none", () => {
    expect(names({ generation: ["modern", "xbox360"] })).toHaveLength(4);
  });

  it("filters by one status at a time: Mythic, or completed", () => {
    const mythicNotComplete = title("Halo 5", { isMythic: true, currentGamerscore: 900 });
    const completedNotMythic = title("Ori", { currentGamerscore: 1000 });
    const all = [...games, mythicNotComplete, completedNotMythic];
    const status = (value: GameFilters["status"]) =>
      showGames(all, { ...NO_FILTERS, status: value }).map((t) => t.name);
    expect(status("mythic")).toEqual(["Gears of War", "Halo 5"]);
    expect(status("completed")).toEqual(["Gears of War", "Ori"]);
    expect(status("any")).toHaveLength(6);
  });

  it("combines filters", () => {
    expect(names({ generation: ["xbox360"], status: "completed" })).toEqual(["Gears of War"]);
    expect(names({ generation: ["modern"], status: "mythic" })).toEqual([]);
  });

  it("sorts", () => {
    // Completed games sink to the bottom; ties go by name.
    expect(names({ sort: "progress" })).toEqual([
      "Forza Horizon 5",
      "Alan Wake",
      "Halo 3",
      "Gears of War",
    ]);
    expect(names({ sort: "gamerscore" })).toEqual([
      "Gears of War",
      "Forza Horizon 5",
      "Alan Wake",
      "Halo 3",
    ]);
    expect(names({ sort: "name" })).toEqual([
      "Alan Wake",
      "Forza Horizon 5",
      "Gears of War",
      "Halo 3",
    ]);
  });

  it("doesn't reorder the list it was given", () => {
    names({ sort: "name" });
    expect(games[0]?.name).toBe("Halo 3");
  });
});

it("counts what's shown", () => {
  expect(countText(92, 92)).toBe("92 games");
  expect(countText(12, 92)).toBe("Showing 12 of 92 games");
});
