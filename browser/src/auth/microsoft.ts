/**
 * Microsoft sign-in, entirely in the browser: the authorization code flow with PKCE, against
 * the Achievement World app registration.
 *
 * 1. beginSignIn() makes a one-time secret (the verifier) and sends you to Microsoft.
 * 2. Microsoft sends you back with a code; finishSignIn() swaps it, plus the secret, for
 *    tokens. Only this browser knows the secret, so a stolen code is useless.
 * 3. accessToken() hands out a valid token, refreshing it when it runs out. Microsoft lets
 *    browser apps refresh for 24 hours; after that you sign in again.
 */
import { AUTHORITY, CLIENT_ID, SCOPE } from "../config";
import { SignInError, signInFailure } from "../errors";
import { connected } from "../network";
import type { Store } from "../storage";

export type SessionStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface PendingSignIn {
  verifier: string;
  state: string;
}

export interface MicrosoftTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // ms since 1970
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number; // seconds
}

const PENDING_KEY = "achievement-world:sign-in";
export const TOKENS_KEY = "microsoft-tokens";
const EXPIRY_MARGIN_MS = 5 * 60 * 1000; // refresh a little early

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return btoa(String.fromCharCode(...array))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomString(byteCount: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

export async function codeChallenge(verifier: string): Promise<string> {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

/** Where to send the browser to sign in. Remembers the secret for when it comes back. */
export async function beginSignIn(redirectUri: string, session: SessionStore): Promise<string> {
  const pending: PendingSignIn = { verifier: randomString(32), state: randomString(16) };
  session.setItem(PENDING_KEY, JSON.stringify(pending));
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPE,
    code_challenge: await codeChallenge(pending.verifier),
    code_challenge_method: "S256",
    state: pending.state,
    // Always ask which account: otherwise Microsoft quietly reuses the last one, and you
    // can't switch accounts after signing out.
    prompt: "select_account",
  });
  return `${AUTHORITY}/authorize?${params}`;
}

/** Whether this page load is Microsoft sending the browser back after signing in. */
export function isSignInRedirect(query: URLSearchParams): boolean {
  return query.has("code") || query.has("error");
}

export class MicrosoftAuth {
  constructor(
    private readonly store: Store,
    private readonly fetcher: typeof fetch = connected,
    private readonly now: () => number = Date.now,
  ) {}

  async finishSignIn(
    query: URLSearchParams,
    redirectUri: string,
    session: SessionStore,
  ): Promise<void> {
    const raw = session.getItem(PENDING_KEY);
    session.removeItem(PENDING_KEY);
    const error = query.get("error");
    if (error) {
      if (error === "access_denied") throw new SignInError("Sign-in was cancelled.");
      throw new SignInError(
        `Microsoft couldn't sign you in: ${query.get("error_description") ?? error}`,
      );
    }
    const pending = raw ? (JSON.parse(raw) as PendingSignIn) : null;
    const code = query.get("code");
    if (!pending || !code || pending.state !== query.get("state")) {
      throw new SignInError("Sign-in didn't complete. Please try again.");
    }
    await this.requestTokens({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: pending.verifier,
    });
  }

  /** A valid access token, or null if you need to sign in (again). */
  async accessToken(): Promise<string | null> {
    const tokens = await this.store.get<MicrosoftTokens>(TOKENS_KEY);
    if (!tokens) return null;
    if (this.now() < tokens.expiresAt - EXPIRY_MARGIN_MS) return tokens.accessToken;
    try {
      const refreshed = await this.requestTokens({
        grant_type: "refresh_token",
        refresh_token: tokens.refreshToken,
      });
      return refreshed.accessToken;
    } catch (error) {
      // Offline, or Microsoft's own trouble: you're still signed in, so try again later.
      if (!(error instanceof SignInError)) throw error;
      await this.signOut(); // The refresh token has run out or been revoked.
      return null;
    }
  }

  async isSignedIn(): Promise<boolean> {
    return (await this.store.get(TOKENS_KEY)) !== undefined;
  }

  async signOut(): Promise<void> {
    await this.store.delete(TOKENS_KEY);
  }

  private async requestTokens(form: Record<string, string>): Promise<MicrosoftTokens> {
    const response = await this.fetcher(`${AUTHORITY}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPE, ...form }),
    });
    if (!response.ok)
      throw signInFailure(`Microsoft sign-in failed (${response.status}).`, response.status);
    const body = (await response.json()) as TokenResponse;
    if (!body.refresh_token) throw new SignInError("Microsoft didn't return a refresh token.");
    const tokens: MicrosoftTokens = {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: this.now() + body.expires_in * 1000,
    };
    await this.store.set(TOKENS_KEY, tokens);
    return tokens;
  }
}
