import { describe, expect, it } from "vitest";
import { beginSignIn, MicrosoftAuth, TOKENS_KEY } from "../src/auth/microsoft";
import { XBOX_KEY, XboxSession } from "../src/auth/xbox";
import { OfflineError } from "../src/errors";
import {
  FRESH_FOR_MS,
  keepingUnchanged,
  Library,
  OFFLINE_MESSAGE,
  OVERVIEW_KEY,
  type Overview,
  startUp,
} from "../src/session";
import { MemoryStore } from "../src/storage";
import { gamerpic, relayUrl } from "../src/xbox/api";
import type { Title } from "../src/xbox/titles";
import {
  fakeFetch,
  fakeSessionStorage,
  json,
  PROFILE,
  SITE,
  TITLE_HISTORY,
  TOKEN_URL,
  tokenResponse,
  USER_AUTH_URL,
  XSTS_URL,
  xstsResponse,
} from "./fakes";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const RELAY_PROFILE = `${SITE}/relay/profile.xboxlive.com/users/xuid(2535)/profile/settings`;
const RELAY_TITLES = `${SITE}/relay/titlehub.xboxlive.com/users/xuid(2535)/titles/titlehistory`;

function setUp(routes: Parameters<typeof fakeFetch>[0]) {
  const store = new MemoryStore();
  const fetcher = fakeFetch({
    [TOKEN_URL]: () => tokenResponse(),
    [USER_AUTH_URL]: () => json({ Token: "user-token" }),
    [XSTS_URL]: () => xstsResponse(),
    [RELAY_PROFILE]: () => json(PROFILE),
    [RELAY_TITLES]: () => json(TITLE_HISTORY),
    ...routes,
  });
  let time = NOW;
  const now = () => time;
  const session = new XboxSession(new MicrosoftAuth(store, fetcher, now), store, fetcher, now);
  const library = new Library(session, store, fetcher, now);
  const start = (query = new URLSearchParams(), sessionStorage = fakeSessionStorage()) =>
    startUp({ library, query, redirectUri: `${SITE}/`, sessionStorage });
  const later = (ms: number) => {
    time += ms;
  };
  return { store, fetcher, library, start, later };
}

async function signedIn(store: MemoryStore) {
  await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW + 3_600_000 });
}

const overviewOf = (state: Awaited<ReturnType<typeof startUp>>): Overview => {
  if (state.kind !== "signed-in") throw new Error(`Not signed in: ${JSON.stringify(state)}`);
  return state.overview;
};

describe("startUp", () => {
  it("finishes signing in and loads your profile and games", async () => {
    const { store, fetcher, start } = setUp({});
    const sessionStorage = fakeSessionStorage();
    const state = new URL(await beginSignIn(`${SITE}/`, sessionStorage)).searchParams.get("state");
    const query = new URLSearchParams({ code: "c", state: state ?? "" });

    const overview = overviewOf(await start(query, sessionStorage));

    expect(overview.profile).toEqual({
      gamertag: "Tester",
      gamerscore: 65945,
      gamerpicUrl: "https://images-eds-ssl.xboxlive.com/image?url=abc&w=128&h=128",
    });
    expect(overview.titles.map((t) => t.name)).toEqual(["Halo Infinite", "NASCAR 09"]);
    expect(overview).toMatchObject({ xuid: "2535", fetchedAt: NOW });
    expect(await store.get(TOKENS_KEY)).toBeDefined();
    expect(await store.get(XBOX_KEY)).toBeDefined();
    expect(await store.get(OVERVIEW_KEY)).toEqual(overview); // kept for next time
    // Xbox data went through the relay, with the Xbox pass.
    const relayed = fetcher.mock.calls.filter(([url]) => String(url).startsWith("/relay/"));
    expect(relayed).toHaveLength(2);
    for (const [, init] of relayed) {
      expect(new Headers(init?.headers).get("authorization")).toBe("XBL3.0 x=hash;xsts-token");
    }
  });

  it("signing in as someone else doesn't keep the last account's Xbox pass", async () => {
    const { store, start } = setUp({});
    await store.set(XBOX_KEY, {
      authorization: "XBL3.0 x=old;old-token",
      xuid: "1111",
      gamertag: "Someone else",
      expiresAt: NOW + 3_600_000, // still good for an hour
    });
    const sessionStorage = fakeSessionStorage();
    const state = new URL(await beginSignIn(`${SITE}/`, sessionStorage)).searchParams.get("state");
    const query = new URLSearchParams({ code: "c", state: state ?? "" });

    expect(overviewOf(await start(query, sessionStorage)).xuid).toBe("2535");
    expect(await store.get(XBOX_KEY)).toMatchObject({ xuid: "2535" });
  });

  it("opens with your saved games without asking Xbox", async () => {
    const { store, fetcher, start, later } = setUp({});
    await signedIn(store);
    const first = overviewOf(await start());
    fetcher.mockClear();
    later(60_000);

    expect(overviewOf(await start())).toEqual(first);
    expect(fetcher.mock.calls.some(([url]) => String(url).startsWith("/relay/"))).toBe(false);
  });

  it("doesn't show someone else's saved games", async () => {
    const { store, start } = setUp({});
    await signedIn(store);
    await store.set(OVERVIEW_KEY, { xuid: "someone-else", titles: [], fetchedAt: NOW });
    expect(overviewOf(await start()).xuid).toBe("2535");
  });

  it("asks you to sign in when nothing is saved", async () => {
    const { start } = setUp({});
    expect(await start()).toEqual({ kind: "signed-out" });
  });

  it("explains a failed sign-in and starts afresh", async () => {
    const { start } = setUp({});
    expect(await start(new URLSearchParams({ error: "access_denied" }))).toEqual({
      kind: "signed-out",
      message: "Sign-in was cancelled.",
    });
  });

  it("signs you out, forgetting your games, if Xbox no longer accepts the saved pass", async () => {
    const { store, start } = setUp({ [RELAY_PROFILE]: () => json({}, 401) });
    await signedIn(store);
    await store.set(OVERVIEW_KEY, { xuid: "someone-else" });
    expect(await start()).toEqual({
      kind: "signed-out",
      message: "Your sign-in has run out. Please sign in again.",
    });
    expect(store.values.size).toBe(0);
  });

  it("opens with your saved games offline, even once the sign-in needs renewing", async () => {
    let online = true;
    const offline = (route: () => Response) => () => {
      if (!online) throw new OfflineError();
      return route();
    };
    const { store, start, later } = setUp({
      [TOKEN_URL]: offline(() => tokenResponse()),
      [USER_AUTH_URL]: offline(() => json({ Token: "user-token" })),
      [XSTS_URL]: offline(() => xstsResponse()),
    });
    await signedIn(store);
    const first = overviewOf(await start());
    online = false;
    later(2 * 24 * 60 * 60 * 1000); // both sign-ins have run out
    expect(overviewOf(await start())).toEqual(first);
    expect(await store.get(TOKENS_KEY)).toBeDefined();
  });

  it("says so when you're offline with nothing saved", async () => {
    const { store, start } = setUp({
      [RELAY_PROFILE]: () => {
        throw new OfflineError();
      },
    });
    await signedIn(store);
    expect(await start()).toEqual({ kind: "failed", message: OFFLINE_MESSAGE });
    expect(await store.get(TOKENS_KEY)).toBeDefined();
  });

  it("reports other failures without signing you out", async () => {
    const { store, start } = setUp({ [RELAY_TITLES]: () => json({}, 503) });
    await signedIn(store);
    expect(await start()).toEqual({
      kind: "failed",
      message: "Something went wrong: Xbox Live request failed (503).",
    });
    expect(await store.get(TOKENS_KEY)).toBeDefined();
  });
});

describe("Library", () => {
  it("counts a saved copy as fresh for five minutes", async () => {
    const { store, library, later } = setUp({});
    await signedIn(store);
    const overview = await library.refresh();
    if (!overview) throw new Error("not signed in");
    expect(library.isFresh(overview)).toBe(true);
    later(FRESH_FOR_MS);
    expect(library.isFresh(overview)).toBe(false);
  });

  it("refresh fetches a new copy and saves it", async () => {
    const { store, library, later } = setUp({});
    await signedIn(store);
    await library.refresh();
    later(FRESH_FOR_MS);
    const again = await library.refresh();
    expect(again?.fetchedAt).toBe(NOW + FRESH_FOR_MS);
    expect((await store.get<Overview>(OVERVIEW_KEY))?.fetchedAt).toBe(NOW + FRESH_FOR_MS);
  });

  it("signing out forgets your games too", async () => {
    const { store, library } = setUp({});
    await signedIn(store);
    await library.refresh();
    await library.signOut();
    expect(store.values.size).toBe(0);
  });
});

it("relay addresses keep the Xbox host, path and query", () => {
  expect(relayUrl("https://titlehub.xboxlive.com/users/xuid(1)/titles?maxItems=5")).toBe(
    "/relay/titlehub.xboxlive.com/users/xuid(1)/titles?maxItems=5",
  );
});

it("gamerpics fill the frame and are sized", () => {
  expect(gamerpic(undefined)).toBeUndefined();
  expect(
    gamerpic("https://images-eds-ssl.xboxlive.com/image?url=a&mode=Padding&background=0xababab"),
  ).toBe("https://images-eds-ssl.xboxlive.com/image?url=a&w=128&h=128");
});

describe("keepingUnchanged", () => {
  const title = (overrides: Partial<Title> = {}): Title => ({
    titleId: "1",
    name: "Halo",
    generation: "modern",
    currentAchievements: 10,
    totalAchievements: 50,
    currentGamerscore: 100,
    totalGamerscore: 1000,
    progressPercentage: 10,
    lastPlayed: "2026-12-01T10:00:00Z",
    imageUrl: "https://example.com/halo.png",
    isMythic: false,
    devices: ["XboxSeries"],
    ...overrides,
  });
  const overview = (titles: Title[], xuid = "1", fetchedAt = NOW): Overview => ({
    xuid,
    profile: { gamertag: "Player", gamerpicUrl: undefined, gamerscore: 100 },
    titles,
    fetchedAt,
  });
  const showing = (titles: Title[]) => ({ kind: "signed-in" as const, overview: overview(titles) });

  it("keeps the games list showing when Xbox sends the same one back", () => {
    const before = [title(), title({ titleId: "2", name: "Forza" })];
    const after = [title(), title({ titleId: "2", name: "Forza" })];
    const next = keepingUnchanged(showing(before), overview(after, "1", NOW + 1));
    expect(next.titles).toBe(before);
    expect(next.fetchedAt).toBe(NOW + 1); // the rest is the new copy
  });

  it("counts details in a different order as the same", () => {
    const { devices, ...rest } = title();
    const reordered = { devices, ...rest } as Title;
    const before = [title()];
    expect(keepingUnchanged(showing(before), overview([reordered])).titles).toBe(before);
  });

  it.each<[string, Partial<Title>]>([
    ["an unlock", { currentAchievements: 11, currentGamerscore: 110 }],
    ["new achievements added to a game", { totalAchievements: 60 }],
    ["playing a game again", { lastPlayed: "2026-12-07T10:00:00Z" }],
    ["a new picture", { imageUrl: "https://example.com/new.png" }],
    ["playing on another device", { devices: ["XboxSeries", "PC"] }],
    ["a mythic", { isMythic: true }],
  ])("uses the new list after %s", (_, change) => {
    const after = [title(change)];
    expect(keepingUnchanged(showing([title()]), overview(after)).titles).toBe(after);
  });

  it("uses the new list when a game is added, removed or moves", () => {
    const one = [title()];
    const two = [title(), title({ titleId: "2" })];
    const swapped = [title({ titleId: "2" }), title()];
    expect(keepingUnchanged(showing(one), overview(two)).titles).toBe(two);
    expect(keepingUnchanged(showing(two), overview(one)).titles).toBe(one);
    expect(keepingUnchanged(showing(two), overview(swapped)).titles).toBe(swapped);
  });

  it("never keeps another account's list, or keeps anything when not signed in", () => {
    const after = [title()];
    expect(keepingUnchanged(showing([title()]), overview(after, "2")).titles).toBe(after);
    expect(keepingUnchanged({ kind: "loading" }, overview(after)).titles).toBe(after);
  });
});
