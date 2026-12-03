import { describe, expect, it } from "vitest";
import { beginSignIn, MicrosoftAuth, TOKENS_KEY } from "../src/auth/microsoft";
import { XBOX_KEY, XboxSession } from "../src/auth/xbox";
import { startUp } from "../src/session";
import { MemoryStore } from "../src/storage";
import { gamerpic, relayUrl } from "../src/xbox/api";
import {
  fakeFetch,
  fakeSessionStorage,
  json,
  PROFILE,
  SITE,
  TOKEN_URL,
  tokenResponse,
  USER_AUTH_URL,
  XSTS_URL,
  xstsResponse,
} from "./fakes";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const RELAY_PROFILE = `${SITE}/relay/profile.xboxlive.com/users/xuid(2535)/profile/settings`;

function setUp(routes: Parameters<typeof fakeFetch>[0]) {
  const store = new MemoryStore();
  const fetcher = fakeFetch({
    [TOKEN_URL]: () => tokenResponse(),
    [USER_AUTH_URL]: () => json({ Token: "user-token" }),
    [XSTS_URL]: () => xstsResponse(),
    [RELAY_PROFILE]: () => json(PROFILE),
    ...routes,
  });
  const now = () => NOW;
  const session = new XboxSession(new MicrosoftAuth(store, fetcher, now), store, fetcher, now);
  return { store, fetcher, session };
}

describe("startUp", () => {
  it("finishes signing in and shows your profile", async () => {
    const { store, fetcher, session } = setUp({});
    const sessionStorage = fakeSessionStorage();
    const state = new URL(await beginSignIn(`${SITE}/`, sessionStorage)).searchParams.get("state");
    const query = new URLSearchParams({ code: "c", state: state ?? "" });

    expect(
      await startUp({ session, query, redirectUri: `${SITE}/`, sessionStorage, fetcher }),
    ).toEqual({
      kind: "signed-in",
      profile: {
        gamertag: "Tester",
        gamerscore: 65945,
        gamerpicUrl: "https://images-eds-ssl.xboxlive.com/image?url=abc&w=128&h=128",
      },
    });
    expect(await store.get(TOKENS_KEY)).toBeDefined();
    expect(await store.get(XBOX_KEY)).toBeDefined();
    // Xbox data went through the relay, with the Xbox pass.
    const profileCall = fetcher.mock.calls.find(([url]) => String(url).startsWith("/relay/"));
    expect(new Headers(profileCall?.[1]?.headers).get("authorization")).toBe(
      "XBL3.0 x=hash;xsts-token",
    );
  });

  it("asks you to sign in when nothing is saved", async () => {
    const { session, fetcher } = setUp({});
    const query = new URLSearchParams();
    expect(
      await startUp({
        session,
        query,
        redirectUri: `${SITE}/`,
        sessionStorage: fakeSessionStorage(),
        fetcher,
      }),
    ).toEqual({ kind: "signed-out" });
  });

  it("explains a failed sign-in and starts afresh", async () => {
    const { session, fetcher } = setUp({});
    const query = new URLSearchParams({ error: "access_denied" });
    expect(
      await startUp({
        session,
        query,
        redirectUri: `${SITE}/`,
        sessionStorage: fakeSessionStorage(),
        fetcher,
      }),
    ).toEqual({ kind: "signed-out", message: "Sign-in was cancelled." });
  });

  it("signs you out if Xbox no longer accepts the saved pass", async () => {
    const { store, session, fetcher } = setUp({ [RELAY_PROFILE]: () => json({}, 401) });
    await store.set(TOKENS_KEY, {
      accessToken: "a",
      refreshToken: "r",
      expiresAt: NOW + 3_600_000,
    });
    const state = await startUp({
      session,
      query: new URLSearchParams(),
      redirectUri: `${SITE}/`,
      sessionStorage: fakeSessionStorage(),
      fetcher,
    });
    expect(state).toEqual({
      kind: "signed-out",
      message: "Your sign-in has run out. Please sign in again.",
    });
    expect(store.values.size).toBe(0);
  });

  it("reports other failures without signing you out", async () => {
    const { store, session, fetcher } = setUp({ [RELAY_PROFILE]: () => json({}, 503) });
    await store.set(TOKENS_KEY, {
      accessToken: "a",
      refreshToken: "r",
      expiresAt: NOW + 3_600_000,
    });
    const state = await startUp({
      session,
      query: new URLSearchParams(),
      redirectUri: `${SITE}/`,
      sessionStorage: fakeSessionStorage(),
      fetcher,
    });
    expect(state).toEqual({
      kind: "failed",
      message: "Something went wrong: Xbox Live request failed (503).",
    });
    expect(await store.get(TOKENS_KEY)).toBeDefined();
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
