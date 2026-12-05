/**
 * Turning a Microsoft sign-in into an Xbox Live pass (an XSTS token). Both steps go straight
 * to Xbox: its sign-in services allow any website, unlike its data services.
 */
import { SignInError, signInFailure, XboxAccountError } from "../errors";
import { connected } from "../network";
import type { Store } from "../storage";
import type { MicrosoftAuth, SessionStore } from "./microsoft";

const USER_AUTH_URL = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize";
// Tokens from the Microsoft identity platform (login.microsoftonline.com) use "d=";
// the old login.live.com ones used "t=".
const RPS_TICKET_PREFIX = "d=";
export const XBOX_KEY = "xbox-credentials";
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export interface XboxCredentials {
  authorization: string; // the Authorization header for Xbox data requests
  xuid: string;
  gamertag: string | undefined;
  expiresAt: number; // ms since 1970
}

interface XstsResponse {
  Token: string;
  NotAfter: string;
  DisplayClaims: { xui: { uhs: string; xid: string; gtg?: string }[] };
}

async function post(fetcher: typeof fetch, url: string, body: unknown): Promise<Response> {
  return fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-xbl-contract-version": "1" },
    body: JSON.stringify(body),
  });
}

export async function authenticate(
  microsoftToken: string,
  fetcher: typeof fetch,
): Promise<XboxCredentials> {
  const user = await post(fetcher, USER_AUTH_URL, {
    Properties: {
      AuthMethod: "RPS",
      SiteName: "user.auth.xboxlive.com",
      RpsTicket: `${RPS_TICKET_PREFIX}${microsoftToken}`,
    },
    RelyingParty: "http://auth.xboxlive.com",
    TokenType: "JWT",
  });
  if (!user.ok) throw signInFailure(`Xbox Live sign-in failed (${user.status}).`, user.status);
  const userToken = ((await user.json()) as { Token: string }).Token;

  const xsts = await post(fetcher, XSTS_URL, {
    Properties: { SandboxId: "RETAIL", UserTokens: [userToken] },
    RelyingParty: "http://xboxlive.com",
    TokenType: "JWT",
  });
  if (xsts.status === 401) {
    const body = (await xsts.json().catch(() => ({}))) as { XErr?: number };
    throw new XboxAccountError(body.XErr);
  }
  if (!xsts.ok)
    throw signInFailure(`Xbox Live authorisation failed (${xsts.status}).`, xsts.status);
  const body = (await xsts.json()) as XstsResponse;
  const claims = body.DisplayClaims.xui[0];
  if (!claims) throw new SignInError("Xbox Live didn't say who you are.");
  return {
    authorization: `XBL3.0 x=${claims.uhs};${body.Token}`,
    xuid: claims.xid,
    gamertag: claims.gtg,
    expiresAt: Date.parse(body.NotAfter),
  };
}

/** Your Xbox pass, kept on this device and renewed from your Microsoft sign-in when it ends. */
export class XboxSession {
  constructor(
    readonly microsoft: MicrosoftAuth,
    private readonly store: Store,
    private readonly fetcher: typeof fetch = connected,
    private readonly now: () => number = Date.now,
  ) {}

  /** Valid Xbox credentials, or null if you need to sign in (again). */
  async credentials(): Promise<XboxCredentials | null> {
    const saved = await this.store.get<XboxCredentials>(XBOX_KEY);
    if (saved && this.now() < saved.expiresAt - EXPIRY_MARGIN_MS) return saved;
    const token = await this.microsoft.accessToken();
    if (!token) return null;
    const fresh = await authenticate(token, this.fetcher);
    await this.store.set(XBOX_KEY, fresh);
    return fresh;
  }

  /**
   * Whose account is signed in, from the saved credentials even if they've run out, so
   * saved data can show without a connection. Undefined if nobody's signed in.
   */
  async savedXuid(): Promise<string | undefined> {
    if (!(await this.microsoft.isSignedIn())) return undefined;
    return (await this.store.get<XboxCredentials>(XBOX_KEY))?.xuid;
  }

  /**
   * Finishes signing in to Microsoft (see MicrosoftAuth), then forgets any Xbox pass kept
   * from before: it may be another account's, which would otherwise be used until it ran out.
   */
  async finishSignIn(
    query: URLSearchParams,
    redirectUri: string,
    session: SessionStore,
  ): Promise<void> {
    await this.microsoft.finishSignIn(query, redirectUri, session);
    await this.store.delete(XBOX_KEY);
  }

  async signOut(): Promise<void> {
    await this.store.delete(XBOX_KEY);
    await this.microsoft.signOut();
  }
}
