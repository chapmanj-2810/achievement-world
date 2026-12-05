import { describe, expect, it } from "vitest";
import {
  beginSignIn,
  codeChallenge,
  isSignInRedirect,
  MicrosoftAuth,
  type MicrosoftTokens,
  TOKENS_KEY,
} from "../src/auth/microsoft";
import { authenticate, XBOX_KEY, type XboxCredentials, XboxSession } from "../src/auth/xbox";
import { CLIENT_ID } from "../src/config";
import { OfflineError, ServiceError, SignInError, XboxAccountError } from "../src/errors";
import { MemoryStore } from "../src/storage";
import {
  fakeFetch,
  fakeSessionStorage,
  json,
  SITE,
  TOKEN_URL,
  tokenResponse,
  USER_AUTH_URL,
  XSTS_URL,
  xstsResponse,
} from "./fakes";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const now = () => NOW;
const REDIRECT = `${SITE}/`;

async function signInRedirect(session = fakeSessionStorage()) {
  const url = new URL(await beginSignIn(REDIRECT, session));
  const state = url.searchParams.get("state") ?? "";
  return { url, session, query: new URLSearchParams({ code: "the-code", state }) };
}

describe("beginSignIn", () => {
  it("sends you to Microsoft with a PKCE challenge for this app", async () => {
    const { url, session } = await signInRedirect();
    expect(url.origin + url.pathname).toBe(
      "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      response_type: "code",
      redirect_uri: REDIRECT,
      scope: "XboxLive.signin offline_access",
      code_challenge_method: "S256",
      prompt: "select_account", // so you can switch accounts
    });
    const pending = JSON.parse(session.getItem("achievement-world:sign-in") ?? "{}");
    expect(url.searchParams.get("code_challenge")).toBe(await codeChallenge(pending.verifier));
    expect(url.searchParams.get("state")).toBe(pending.state);
  });

  it("uses a new secret every time", async () => {
    const first = (await signInRedirect()).url.searchParams;
    const second = (await signInRedirect()).url.searchParams;
    expect(first.get("state")).not.toBe(second.get("state"));
    expect(first.get("code_challenge")).not.toBe(second.get("code_challenge"));
  });
});

it("PKCE challenge matches the RFC 7636 example", async () => {
  expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
});

it("recognises Microsoft sending the browser back", () => {
  expect(isSignInRedirect(new URLSearchParams("code=x&state=y"))).toBe(true);
  expect(isSignInRedirect(new URLSearchParams("error=access_denied"))).toBe(true);
  expect(isSignInRedirect(new URLSearchParams(""))).toBe(false);
});

describe("MicrosoftAuth", () => {
  it("swaps the code and secret for tokens, kept on the device", async () => {
    const store = new MemoryStore();
    let sent: URLSearchParams | undefined;
    const fetcher = fakeFetch({
      [TOKEN_URL]: async (request) => {
        sent = new URLSearchParams(await request.text());
        return tokenResponse();
      },
    });
    const { session, query } = await signInRedirect();
    const pending = JSON.parse(session.getItem("achievement-world:sign-in") ?? "{}");

    await new MicrosoftAuth(store, fetcher, now).finishSignIn(query, REDIRECT, session);

    expect(Object.fromEntries(sent ?? [])).toMatchObject({
      client_id: CLIENT_ID,
      grant_type: "authorization_code",
      code: "the-code",
      redirect_uri: REDIRECT,
      code_verifier: pending.verifier,
    });
    expect(await store.get<MicrosoftTokens>(TOKENS_KEY)).toEqual({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: NOW + 3600 * 1000,
    });
    expect(session.getItem("achievement-world:sign-in")).toBeNull(); // used up
  });

  it("refuses a code it didn't ask for", async () => {
    const { session } = await signInRedirect();
    const forged = new URLSearchParams({ code: "x", state: "someone-elses" });
    const auth = new MicrosoftAuth(new MemoryStore(), fakeFetch({}), now);
    await expect(auth.finishSignIn(forged, REDIRECT, session)).rejects.toThrow(
      "Sign-in didn't complete",
    );
  });

  it("explains a cancelled sign-in", async () => {
    const auth = new MicrosoftAuth(new MemoryStore(), fakeFetch({}), now);
    const query = new URLSearchParams({ error: "access_denied" });
    await expect(auth.finishSignIn(query, REDIRECT, fakeSessionStorage())).rejects.toThrow(
      "Sign-in was cancelled.",
    );
  });

  it("hands out a saved token until it's about to run out", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW + 600_000 });
    expect(await new MicrosoftAuth(store, fakeFetch({}), now).accessToken()).toBe("a");
  });

  it("refreshes a token that's run out", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    let sent: URLSearchParams | undefined;
    const fetcher = fakeFetch({
      [TOKEN_URL]: async (request) => {
        sent = new URLSearchParams(await request.text());
        return tokenResponse(2);
      },
    });
    expect(await new MicrosoftAuth(store, fetcher, now).accessToken()).toBe("access-2");
    expect(sent?.get("grant_type")).toBe("refresh_token");
    expect(sent?.get("refresh_token")).toBe("r");
    expect((await store.get<MicrosoftTokens>(TOKENS_KEY))?.refreshToken).toBe("refresh-2");
  });

  it("signs you out when the refresh is refused (after 24 hours)", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    const fetcher = fakeFetch({ [TOKEN_URL]: () => json({ error: "invalid_grant" }, 400) });
    expect(await new MicrosoftAuth(store, fetcher, now).accessToken()).toBeNull();
    expect(await store.get(TOKENS_KEY)).toBeUndefined();
  });

  it("stays signed in when it can't refresh because you're offline", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    const fetcher = fakeFetch({
      [TOKEN_URL]: () => {
        throw new OfflineError();
      },
    });
    await expect(new MicrosoftAuth(store, fetcher, now).accessToken()).rejects.toBeInstanceOf(
      OfflineError,
    );
    expect(await store.get(TOKENS_KEY)).toBeDefined();
  });

  it("stays signed in when Microsoft's servers have trouble", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    const fetcher = fakeFetch({ [TOKEN_URL]: () => json({}, 503) });
    await expect(new MicrosoftAuth(store, fetcher, now).accessToken()).rejects.toBeInstanceOf(
      ServiceError,
    );
    expect(await store.get(TOKENS_KEY)).toBeDefined();
  });

  it("is signed out with nothing saved", async () => {
    expect(await new MicrosoftAuth(new MemoryStore(), fakeFetch({}), now).accessToken()).toBeNull();
  });
});

describe("Xbox", () => {
  it("turns a Microsoft token into an Xbox pass", async () => {
    let ticket: unknown;
    const fetcher = fakeFetch({
      [USER_AUTH_URL]: async (request) => {
        ticket = (await request.json()).Properties.RpsTicket;
        return json({ Token: "user-token" });
      },
      [XSTS_URL]: () => xstsResponse(),
    });
    expect(await authenticate("ms-token", fetcher)).toEqual({
      authorization: "XBL3.0 x=hash;xsts-token",
      xuid: "2535",
      gamertag: "Tester",
      expiresAt: Date.parse("2026-12-04T10:00:00Z"),
    });
    expect(ticket).toBe("d=ms-token");
  });

  it("explains an account Xbox refuses", async () => {
    const fetcher = fakeFetch({
      [USER_AUTH_URL]: () => json({ Token: "user-token" }),
      [XSTS_URL]: () => json({ XErr: 2148916233 }, 401),
    });
    const error = await authenticate("ms-token", fetcher).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(XboxAccountError);
    expect((error as Error).message).toContain("no Xbox profile");
  });

  it("reports a failed Xbox sign-in", async () => {
    const fetcher = fakeFetch({ [USER_AUTH_URL]: () => json({}, 400) });
    await expect(authenticate("ms-token", fetcher)).rejects.toBeInstanceOf(SignInError);
  });

  it("tells Xbox's own trouble apart from a refused sign-in", async () => {
    const fetcher = fakeFetch({ [USER_AUTH_URL]: () => json({}, 502) });
    await expect(authenticate("ms-token", fetcher)).rejects.toBeInstanceOf(ServiceError);
  });

  it("knows whose account is signed in without a connection", async () => {
    const store = new MemoryStore();
    const session = new XboxSession(new MicrosoftAuth(store, fakeFetch({}), now), store);
    await store.set(XBOX_KEY, { authorization: "x", xuid: "2535", expiresAt: NOW - 1 });
    expect(await session.savedXuid()).toBeUndefined(); // not signed in to Microsoft
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    expect(await session.savedXuid()).toBe("2535");
  });

  it("keeps the pass until it's about to run out, then renews it", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW + 600_000 });
    const saved: XboxCredentials = {
      authorization: "old",
      xuid: "2535",
      gamertag: "Tester",
      expiresAt: NOW + 600_000,
    };
    await store.set(XBOX_KEY, saved);
    const fetcher = fakeFetch({
      [USER_AUTH_URL]: () => json({ Token: "user-token" }),
      [XSTS_URL]: () => xstsResponse(),
    });
    const microsoft = new MicrosoftAuth(store, fetcher, now);

    expect(await new XboxSession(microsoft, store, fetcher, now).credentials()).toEqual(saved);
    expect(fetcher).not.toHaveBeenCalled();

    const later = () => NOW + 590_000;
    const renewed = await new XboxSession(microsoft, store, fetcher, later).credentials();
    expect(renewed?.authorization).toBe("XBL3.0 x=hash;xsts-token");
    expect(await store.get(XBOX_KEY)).toEqual(renewed);
  });

  it("signing out forgets both sign-ins", async () => {
    const store = new MemoryStore();
    await store.set(TOKENS_KEY, { accessToken: "a", refreshToken: "r", expiresAt: NOW });
    await store.set(XBOX_KEY, { authorization: "x", xuid: "1", expiresAt: NOW });
    const microsoft = new MicrosoftAuth(store, fakeFetch({}), now);
    await new XboxSession(microsoft, store, fakeFetch({}), now).signOut();
    expect(store.values.size).toBe(0);
  });
});
