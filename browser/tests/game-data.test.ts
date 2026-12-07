import { describe, expect, it } from "vitest";
import {
  MS_SEARCH_URL,
  STEAM_DETAILS_URL,
  STEAM_SEARCH_URL,
  WIKIPEDIA_API_URL,
} from "../src/artwork";
import { MicrosoftAuth, TOKENS_KEY } from "../src/auth/microsoft";
import { XboxSession } from "../src/auth/xbox";
import { makeBackup } from "../src/backup";
import { OfflineError } from "../src/errors";
import { gameGoal, goalKey } from "../src/hunt";
import { SHOWCASE_SIZE } from "../src/profile";
import {
  DETAILS_FOR_MS,
  Library,
  MIN_MARKETPLACE_BACKGROUND_BYTES,
  PARALLEL_GAMES,
  RARITY_FOR_MS,
} from "../src/session";
import { DEFAULT_SETTINGS } from "../src/settings";
import { MemoryStore } from "../src/storage";
import { chartSeries, MEASURES } from "../src/timeline";
import type { Achievement } from "../src/xbox/achievements";
import { relayUrl } from "../src/xbox/api";
import { parseTitleHistory, type Title } from "../src/xbox/titles";
import {
  fakeFetch,
  json,
  type Route,
  rawTitle,
  SITE,
  TITLE_HISTORY,
  TOKEN_URL,
  tokenResponse,
  USER_AUTH_URL,
  XSTS_URL,
  xstsResponse,
} from "./fakes";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const XBOX = `${SITE}/relay/achievements.xboxlive.com/users/xuid(2535)`;
const DETAILS = `${SITE}/relay/titlehub.xboxlive.com/users/xuid(2535)/titles/titleid(`;
const MARKETPLACE = `${SITE}/relay/download.xbox.com/content/images/`;
const [HALO, NASCAR] = parseTitleHistory(TITLE_HISTORY) as [Title, Title];
const STEAM_SEARCH = SITE + relayUrl(STEAM_SEARCH_URL);
// Searching other stores and Wikipedia by name finds nothing, unless a test says otherwise.
const NO_ARTWORK: Record<string, Route> = {
  [SITE + relayUrl(MS_SEARCH_URL)]: () => json({ Payload: { SearchResults: [] } }),
  [STEAM_SEARCH]: () => json({ items: [] }),
  [WIKIPEDIA_API_URL]: () => json({ query: { pages: { "-1": { title: "x", missing: "" } } } }),
};

const modernAchievement = (id: string, achieved: boolean) => ({
  id,
  name: `Achievement ${id}`,
  progressState: achieved ? "Achieved" : "NotStarted",
  progression: { timeUnlocked: achieved ? "2026-11-30T21:00:00Z" : null },
  rewards: [{ type: "Gamerscore", value: "10" }],
});

const legacyAchievement = (id: number, timeUnlocked?: string) => ({
  id,
  titleId: 1161889913,
  name: `Achievement ${id}`,
  gamerscore: 10,
  ...(timeUnlocked ? { timeUnlocked } : {}),
});

async function setUp(routes: Record<string, Route>) {
  const store = new MemoryStore();
  await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW + 3_600_000 });
  const fetcher = fakeFetch({
    [TOKEN_URL]: () => tokenResponse(),
    [USER_AUTH_URL]: () => json({ Token: "user-token" }),
    [XSTS_URL]: () => xstsResponse(),
    ...NO_ARTWORK,
    ...routes,
  });
  let time = NOW;
  const now = () => time;
  const session = new XboxSession(new MicrosoftAuth(store, fetcher, now), store, fetcher, now);
  const library = new Library(session, store, fetcher, now);
  // Requests for Xbox's data and pictures (not the name search for artwork).
  const relayed = () =>
    fetcher.mock.calls.filter(([url]) => /^\/relay\/[^/]*xbox/.test(String(url)));
  return {
    store,
    fetcher,
    library,
    relayed,
    later: (ms: number) => {
      time += ms;
    },
  };
}

describe("achievements", () => {
  it("reads every page of a modern game's achievements", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: (request) =>
        new URL(request.url).searchParams.get("continuationToken")
          ? json({ achievements: [modernAchievement("2", false)], pagingInfo: {} })
          : json({
              achievements: [modernAchievement("1", true)],
              pagingInfo: { continuationToken: "next" },
            }),
    });
    const achievements = await library.achievements(HALO);
    expect(achievements.map((a) => [a.id, a.isUnlocked])).toEqual([
      ["1", true],
      ["2", false],
    ]);
    const [first] = relayed();
    expect(new URL(String(first?.[0]), SITE).searchParams.get("titleId")).toBe(HALO.titleId);
    expect(new Headers(first?.[1]?.headers).get("x-xbl-contract-version")).toBe("4");
  });

  it("puts an Xbox 360 game's full list together with your unlocks", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/titleachievements`]: () =>
        json({ achievements: [legacyAchievement(1), legacyAchievement(2)] }),
      [`${XBOX}/achievements`]: () =>
        json({ achievements: [legacyAchievement(2, "2009-06-01T12:00:00Z")] }),
    });
    const achievements = await library.achievements(NASCAR);
    expect(achievements.map((a) => [a.id, a.isUnlocked, a.unlockedAt])).toEqual([
      ["1", false, undefined],
      ["2", true, "2009-06-01T12:00:00Z"],
    ]);
    for (const [, init] of relayed()) {
      expect(new Headers(init?.headers).get("x-xbl-contract-version")).toBe("3");
    }
  });

  it("are kept until the game's progress changes, or for a week, for their rarity", async () => {
    const { library, relayed, later } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    await library.achievements(HALO);
    later(RARITY_FOR_MS.modern - 1);
    await library.achievements(HALO);
    expect(relayed()).toHaveLength(1);

    await library.achievements({ ...HALO, currentAchievements: HALO.currentAchievements + 1 });
    expect(relayed()).toHaveLength(2);

    later(RARITY_FOR_MS.modern);
    await library.achievements({ ...HALO, currentAchievements: HALO.currentAchievements + 1 });
    expect(relayed()).toHaveLength(3);
  });

  it("an Xbox 360 game's are kept for a month", async () => {
    const { library, relayed, later } = await setUp({
      [XBOX]: () => json({ achievements: [legacyAchievement(1)] }),
    });
    await library.achievements(NASCAR);
    const asked = relayed().length;
    later(RARITY_FOR_MS.xbox360 - 1);
    await library.achievements(NASCAR);
    expect(relayed()).toHaveLength(asked);
    later(1);
    await library.achievements(NASCAR);
    expect(relayed()).toHaveLength(asked * 2);
  });

  it("are asked for again when achievements are added to a game", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    await library.achievements(HALO);
    await library.achievements({ ...HALO, totalAchievements: HALO.totalAchievements + 10 });
    await library.achievements({
      ...HALO,
      totalAchievements: HALO.totalAchievements + 10,
      totalGamerscore: HALO.totalGamerscore + 250,
    });
    expect(relayed()).toHaveLength(3);
  });

  it("aren't kept when Xbox fails", async () => {
    const { library, store } = await setUp({ [`${XBOX}/achievements`]: () => json({}, 503) });
    await expect(library.achievements(HALO)).rejects.toThrow("Xbox Live request failed (503).");
    expect((await store.keys()).some((key) => key.startsWith("achievements:"))).toBe(false);
  });
});

describe("details", () => {
  const listing = (screenshot: boolean) => () =>
    json({
      titles: [
        {
          name: "x",
          detail: { shortDescription: "A game about driving very fast cars." },
          images: screenshot
            ? [{ type: "Screenshot", url: "http://store-images.s-microsoft.com/image/shot" }]
            : [],
        },
      ],
    });
  const image =
    (bytes: number, status = 200) =>
    () =>
      new Response(new Uint8Array(bytes), {
        status,
        headers: { "Content-Type": "image/jpeg" },
      });

  it("uses the store's description and first screenshot, sized for the banner", async () => {
    const { library } = await setUp({ [DETAILS]: listing(true) });
    expect(await library.details(HALO)).toEqual({
      description: "A game about driving very fast cars.",
      bannerUrl: "https://store-images.s-microsoft.com/image/shot?w=1600",
    });
  });

  it("uses the Xbox 360 Marketplace background for a delisted 360 game", async () => {
    const { library } = await setUp({
      [DETAILS]: listing(false),
      [MARKETPLACE]: image(MIN_MARKETPLACE_BACKGROUND_BYTES),
    });
    expect((await library.details(NASCAR)).bannerUrl).toBe(
      "/relay/download.xbox.com/content/images/66acd000-77fe-1000-9115-d80245410879/1033/background.jpg",
    );
  });

  it("skips a nearly empty or missing Marketplace background", async () => {
    for (const background of [image(MIN_MARKETPLACE_BACKGROUND_BYTES - 1), image(0, 404)]) {
      const { library } = await setUp({ [DETAILS]: listing(false), [MARKETPLACE]: background });
      expect((await library.details(NASCAR)).bannerUrl).toBeUndefined();
    }
  });

  it("searches other stores by name when Xbox has no pictures of the game", async () => {
    const { library } = await setUp({
      [DETAILS]: listing(false),
      [MARKETPLACE]: image(0, 404),
      [STEAM_SEARCH]: () => json({ items: [{ id: 7, name: "NASCAR 09" }] }),
      [SITE + relayUrl(STEAM_DETAILS_URL)]: () =>
        json({
          7: {
            data: {
              release_date: { date: "Jun 10, 2008" },
              screenshots: [{ path_full: "https://shared.akamai.steamstatic.com/shot.jpg" }],
            },
          },
        }),
    });
    expect((await library.details(NASCAR)).bannerUrl).toBe(
      "https://shared.akamai.steamstatic.com/shot.jpg",
    );
  });

  it("leave the banner out, and try again next time, if the name search couldn't finish", async () => {
    const { library, store } = await setUp({
      [DETAILS]: listing(false),
      [STEAM_SEARCH]: () => new Response(null, { status: 503 }),
    });
    expect((await library.details(HALO)).bannerUrl).toBeUndefined();
    const kept = await store.keys();
    expect(kept.some((key) => key.startsWith("details:") || key.startsWith("artwork:"))).toBe(
      false,
    );
  });

  it("are kept for a month", async () => {
    const { library, relayed, later } = await setUp({ [DETAILS]: listing(true) });
    await library.details(HALO);
    later(DETAILS_FOR_MS - 1);
    await library.details(HALO);
    expect(relayed()).toHaveLength(1);
    later(1);
    await library.details(HALO);
    expect(relayed()).toHaveLength(2);
  });

  it("never fail the page: what couldn't load is left out, and tried again next time", async () => {
    const { library, relayed } = await setUp({
      [DETAILS]: () => json({}, 503),
      [MARKETPLACE]: image(0, 503),
    });
    expect(await library.details(NASCAR)).toEqual({ description: undefined, bannerUrl: undefined });
    const calls = relayed().length;
    await library.details(NASCAR);
    expect(relayed().length).toBe(calls * 2);
  });
});

it("offline, what's kept is used however old it is, and you stay signed in", async () => {
  const { library, fetcher, store, later } = await setUp({
    [`${XBOX}/achievements`]: () =>
      json({ achievements: [modernAchievement("1", true), modernAchievement("2", false)] }),
    [DETAILS]: () =>
      json({
        titles: [
          {
            name: "x",
            detail: { shortDescription: "Master Chief returns in the most expansive Halo yet." },
            images: [{ type: "Screenshot", url: "http://store-images.s-microsoft.com/image/shot" }],
          },
        ],
      }),
  });
  const achievements = await library.achievements(HALO);
  const inOrder = await library.inUnlockOrder(HALO);
  const details = await library.details(HALO);
  expect(details.description).toBe("Master Chief returns in the most expansive Halo yet.");

  later(3 * RARITY_FOR_MS.xbox360); // everything kept is old, and both sign-ins have run out
  fetcher.mockImplementation(async () => {
    throw new OfflineError();
  });
  expect(await library.achievements(HALO)).toEqual(achievements);
  expect(await library.inUnlockOrder(HALO)).toEqual(inOrder);
  expect(await library.unlocked(HALO)).toEqual(inOrder);
  expect(await library.details(HALO)).toEqual(details);
  expect((await library.progress([HALO])).failedGames).toBe(0);
  await library.rarest([HALO]);
  expect(await (await library.hallOfFame()).entries()).toEqual([]);
  // A game never opened isn't there.
  await expect(library.achievements(NASCAR)).rejects.toBeInstanceOf(OfflineError);
  expect(await store.get(TOKENS_KEY)).toBeDefined();
});

it("signing out forgets every game's achievements, details and artwork too", async () => {
  const { library, store } = await setUp({
    [`${XBOX}/achievements`]: () => json({ achievements: [] }),
    [DETAILS]: () => json({ titles: [] }),
  });
  await library.achievements(HALO);
  await library.details(HALO);
  expect((await store.keys()).some((key) => key.startsWith("artwork:"))).toBe(true);
  await store.set("settings", { keep: true }); // not tied to the sign-in
  await library.signOut();
  expect(await store.keys()).toEqual(["settings"]);
});

describe("profile", () => {
  const percentAchievement = (id: string, percent: number) => ({
    ...modernAchievement(id, true),
    rarity: { currentPercentage: percent },
  });

  it("asks only for a game's unlocked achievements, and keeps them", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    expect((await library.unlocked(HALO)).map((a) => a.id)).toEqual(["1"]);
    const url = new URL(String(relayed()[0]?.[0]), SITE);
    expect(url.searchParams.get("unlockedOnly")).toBe("true");
    await library.unlocked(HALO);
    expect(relayed()).toHaveLength(1);
  });

  it("uses a game's full list instead, if that's kept", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: () =>
        json({ achievements: [modernAchievement("1", true), modernAchievement("2", false)] }),
    });
    await library.achievements(HALO);
    expect((await library.unlocked(HALO)).map((a) => a.id)).toEqual(["1"]);
    expect(relayed()).toHaveLength(1);
  });

  it("hands over the unlocked ones already on the device, without asking Xbox", async () => {
    const { library, relayed, later } = await setUp({
      [`${XBOX}/achievements`]: () =>
        json({ achievements: [modernAchievement("1", true), modernAchievement("2", false)] }),
    });
    expect(await library.keptUnlocked(HALO)).toBeUndefined();
    await library.unlocked(HALO); // as the profile does
    later(RARITY_FOR_MS.xbox360); // even once they're old
    const asked = relayed().length;
    expect((await library.keptUnlocked(HALO))?.map((a) => a.id)).toEqual(["1"]);
    expect(relayed()).toHaveLength(asked);
    // Not once the game's progress has changed: they'd be out of date.
    const moved = { ...HALO, currentAchievements: HALO.currentAchievements + 1 };
    expect(await library.keptUnlocked(moved)).toBeUndefined();
  });

  it("an Xbox 360 game's unlocked list is just /achievements", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: () =>
        json({ achievements: [legacyAchievement(2, "2009-06-01T12:00:00Z")] }),
    });
    const unlocked = await library.unlocked(NASCAR);
    expect(unlocked.map((a) => [a.id, a.isUnlocked])).toEqual([["2", true]]);
    expect(relayed().map(([url]) => String(url))).toEqual([
      expect.stringContaining("/achievements?titleId=1161889913"),
    ]);
  });

  it("finds your rarest achievements, leaving out games Xbox can't load", async () => {
    const { library } = await setUp({
      [`${XBOX}/achievements`]: (request) =>
        new URL(request.url).searchParams.get("titleId") === HALO.titleId
          ? json({ achievements: [percentAchievement("1", 3), percentAchievement("2", 0.5)] })
          : json({}, 503),
    });
    const shown = await library.rarest([HALO, NASCAR]);
    expect(shown.map((e) => [e.titleName, e.achievement.id])).toEqual([
      ["Halo Infinite", "2"],
      ["Halo Infinite", "1"],
    ]);
  });

  it("progress uses Xbox's unlock order, even when a game's full list is kept", async () => {
    // A 360 game's full list is in the game's own order; /achievements is newest first.
    const { library, relayed } = await setUp({
      [`${XBOX}/titleachievements`]: () =>
        json({ achievements: [legacyAchievement(1), legacyAchievement(2)] }),
      [`${XBOX}/achievements`]: () =>
        json({
          achievements: [
            legacyAchievement(2, "2009-06-02T12:00:00Z"),
            legacyAchievement(1, "1753-01-01T00:00:00Z"), // undated: before the 2nd June
          ],
        }),
    });
    await library.achievements(NASCAR);
    const before = relayed().length;
    const { timeline, failedGames, gamesWithUnlocks } = await library.progress([NASCAR]);
    expect(relayed().length).toBe(before + 1);
    expect([failedGames, gamesWithUnlocks, timeline.undated.length]).toEqual([0, 1, 1]);
    // No first Xbox date, so the earliest dated unlock is as early as it could be.
    expect(timeline.series.gamerscore.map((t) => [t.high, t.low])).toEqual([[20, 20]]);
  });

  it("progress and rarest at once ask Xbox about each game only once", async () => {
    const { library, relayed } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    const [progress] = await Promise.all([
      library.progress([HALO, NASCAR]),
      library.rarest([HALO, NASCAR]),
    ]);
    expect(relayed()).toHaveLength(2);
    expect(progress.timeline.series.achievements.at(-1)?.low).toBe(2);
  });

  it("the progress chart uses kept lists however old; rows showing rarity re-check them", async () => {
    const { library, relayed, later } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    await library.progress([HALO, NASCAR]);
    expect(relayed()).toHaveLength(2);

    later(RARITY_FOR_MS.xbox360 * 12); // a year on, nothing played
    await library.progress([HALO, NASCAR]);
    expect(relayed()).toHaveLength(2);

    await library.rarest([HALO, NASCAR]);
    expect(relayed()).toHaveLength(4);
    await library.recent([HALO, NASCAR]);
    await library.progress([HALO, NASCAR]);
    expect(relayed()).toHaveLength(4); // all re-checked just now

    // A week on, only the newer game's rarity is out of date; the Xbox 360 one has a month.
    later(RARITY_FOR_MS.modern);
    await library.recent([HALO, NASCAR]);
    await library.rarest([HALO, NASCAR]);
    expect(relayed()).toHaveLength(5);
    expect(String(relayed()[4]?.[0])).toContain(`titleId=${HALO.titleId}`);
  });

  describe("recent unlocks", () => {
    // Games played on 1 December, 30 November, 29 November..., most recent first.
    const games = Array.from({ length: PARALLEL_GAMES + 3 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 11, 1 - i, 20)).toISOString();
      return parseTitleHistory({
        titles: [
          rawTitle(
            {
              titleId: String(100 + i),
              name: `Game ${i}`,
              titleHistory: { lastTimePlayed: day },
            },
            { currentAchievements: 1, currentGamerscore: 10 },
          ),
        ],
      })[0] as Title;
    });
    // Each game's unlocks: `count` of them, an hour apart, ending when it was last played.
    const unlocksOf = (count: number) => (request: Request) => {
      const game = games.find(
        (g) => g.titleId === new URL(request.url).searchParams.get("titleId"),
      );
      const end = Date.parse(game?.lastPlayed ?? "");
      return json({
        achievements: Array.from({ length: count }, (_, i) => ({
          ...modernAchievement(String(i), true),
          progression: { timeUnlocked: new Date(end - i * 3_600_000).toISOString() },
        })),
      });
    };

    it("reads the most recently played games first, and stops once no other could be newer", async () => {
      const perGame = Math.ceil(SHOWCASE_SIZE / PARALLEL_GAMES);
      const { library, relayed } = await setUp({ [`${XBOX}/achievements`]: unlocksOf(perGame) });
      const shown = await library.recent([...games].reverse());
      expect(shown).toHaveLength(SHOWCASE_SIZE);
      expect(shown[0]?.titleName).toBe("Game 0");
      expect(relayed()).toHaveLength(PARALLEL_GAMES); // the rest were played earlier
    });

    it("reads on while the row isn't full", async () => {
      const { library, relayed } = await setUp({ [`${XBOX}/achievements`]: unlocksOf(1) });
      const shown = await library.recent(games);
      expect(shown.map((e) => e.titleName)).toEqual(games.map((g) => g.name));
      expect(relayed()).toHaveLength(games.length);
    });

    it("progress since a date reads only the games played since, and agrees with the full history", async () => {
      const since = Date.UTC(2026, 10, 28); // the 4 games played from 28 November on
      const { library, relayed } = await setUp({ [`${XBOX}/achievements`]: unlocksOf(1) });
      const quick = await library.progress(games, since);
      expect(relayed()).toHaveLength(4);
      const full = await library.progress(games);
      for (const measure of MEASURES) {
        expect(chartSeries(quick.timeline.series[measure], since, NOW)).toEqual(
          chartSeries(full.timeline.series[measure], since, NOW),
        );
      }
      expect([quick.since, full.since, quick.gamesWithUnlocks]).toEqual([since, undefined, 9]);
    });

    it("progress since a date reads everything when an undated unlock could be older", async () => {
      // The latest game's first unlock has no date, and nothing says how early it could be.
      const { library, relayed } = await setUp({
        [`${XBOX}/achievements`]: (request) =>
          new URL(request.url).searchParams.get("titleId") === games[0]?.titleId
            ? json({
                achievements: [
                  modernAchievement("1", true),
                  {
                    ...modernAchievement("2", true),
                    progression: { timeUnlocked: "1753-01-01T00:00:00Z" },
                  },
                ],
              })
            : unlocksOf(1)(request),
      });
      const progress = await library.progress(games, Date.UTC(2026, 10, 28));
      expect(progress.since).toBeUndefined();
      expect(relayed()).toHaveLength(games.length);
    });

    it("leaves out games Xbox can't load", async () => {
      const { library } = await setUp({
        [`${XBOX}/achievements`]: (request) =>
          new URL(request.url).searchParams.get("titleId") === games[0]?.titleId
            ? json({}, 503)
            : unlocksOf(1)(request),
      });
      expect((await library.recent(games.slice(0, 2))).map((e) => e.titleName)).toEqual(["Game 1"]);
    });
  });

  it("progress counts the games Xbox couldn't load", async () => {
    const { library } = await setUp({
      [`${XBOX}/achievements`]: (request) =>
        new URL(request.url).searchParams.get("titleId") === HALO.titleId
          ? json({ achievements: [modernAchievement("1", true)] })
          : json({}, 503),
    });
    const progress = await library.progress([HALO, NASCAR]);
    expect([progress.failedGames, progress.gamesWithUnlocks]).toEqual([1, 1]);
    // Tried again next time, rather than remembered as empty.
    expect((await library.progress([HALO, NASCAR])).failedGames).toBe(1);
  });

  it("progress uses your first Xbox date from settings", async () => {
    const { library } = await setUp({
      [`${XBOX}/achievements`]: () =>
        json({
          achievements: [
            legacyAchievement(2, "2009-06-02T12:00:00Z"),
            legacyAchievement(1, "1753-01-01T00:00:00Z"),
          ],
        }),
    });
    await library.saveSettings({ alwaysShowSecrets: false, firstXbox: "2007-10" });
    const { timeline, firstXbox } = await library.progress([NASCAR]);
    expect(firstXbox).toBe(Date.UTC(2007, 9, 1));
    expect(timeline.start).toBe(Date.UTC(2007, 9, 1));
  });

  it("backs up and restores your settings, hall of fame, tags and hunt", async () => {
    const { library, store } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    await store.set("overview", {
      xuid: "2535",
      profile: { gamertag: "Tester", gamerscore: 0, gamerpicUrl: undefined },
      titles: [],
      fetchedAt: NOW,
    });
    const [unlocked] = await library.unlocked(HALO);
    await (await library.hallOfFame()).add(HALO, unlocked as Achievement);
    await library.saveSettings({ alwaysShowSecrets: true, firstXbox: "2007-10" });
    await library.saveTags({ "11": { "1": ["multiplayer"], "2": ["missable"] } });
    await (await library.hunt()).add(gameGoal(HALO, NOW));
    const backup = await library.backup();
    expect(backup.hunt.map(goalKey)).toEqual([`game/${HALO.titleId}`]);
    expect(backup).toMatchObject({ xuid: "2535", gamertag: "Tester" });
    expect(backup.hallOfFame).toHaveLength(1);
    expect(backup.tags).toEqual({ "11": { "1": ["multiplayer"], "2": ["missable"] } });

    // On another device, or after clearing the browser's data:
    await library.signOut();
    await store.delete("hall-of-fame:2535");
    await store.delete("hunt:2535");
    await store.delete("settings");
    // Tags already on this device are kept, and the backup's are added.
    await library.saveTags({ "11": { "1": ["coop"] }, "12": { "5": ["missable"] } });
    await store.set(TOKENS_KEY, {
      accessToken: "a",
      refreshToken: "r",
      expiresAt: NOW + 3_600_000,
    });
    const restored = await library.restore(backup);
    expect([restored.added, restored.left, restored.tagged, restored.hunted]).toEqual([1, 0, 2, 1]);
    expect((await (await library.hunt()).goals()).map(goalKey)).toEqual([`game/${HALO.titleId}`]);
    expect(await library.tags()).toEqual({
      "11": { "1": ["multiplayer", "coop"], "2": ["missable"] },
      "12": { "5": ["missable"] },
    });
    expect(await library.settings()).toEqual({ alwaysShowSecrets: true, firstXbox: "2007-10" });
    expect((await (await library.hallOfFame()).entries()).map((e) => e.achievement.id)).toEqual([
      "1",
    ]);
  });

  it("won't restore someone else's backup", async () => {
    const { library } = await setUp({});
    const theirs = makeBackup("9999", "Someone", DEFAULT_SETTINGS, [], {}, [], [], NOW);
    await expect(library.restore(theirs)).rejects.toThrow(
      "This backup is for Someone's Xbox account. Sign in as them to restore it.",
    );
    expect(await library.settings()).toEqual(DEFAULT_SETTINGS);
  });

  it("settings are kept when you sign out", async () => {
    const { library } = await setUp({});
    await library.saveSettings({ alwaysShowSecrets: true, firstXbox: "" });
    await library.signOut();
    expect((await library.settings()).alwaysShowSecrets).toBe(true);
  });

  it("signing out keeps your hall of fame and hunt", async () => {
    const { library, store } = await setUp({
      [`${XBOX}/achievements`]: () => json({ achievements: [modernAchievement("1", true)] }),
    });
    const [unlocked] = await library.unlocked(HALO);
    await (await library.hallOfFame()).add(HALO, unlocked as Achievement);
    await library.saveTags({ "11": { "1": ["missable"] } });
    await (await library.hunt()).add(gameGoal(HALO, NOW));
    await library.signOut();
    expect((await store.keys()).sort()).toEqual([
      "achievement-tags",
      "hall-of-fame:2535",
      "hunt:2535",
    ]);
  });
});
