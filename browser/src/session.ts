/**
 * What the app shows when it opens (finishing a sign-in, then your games), and keeping
 * your games on this device so the app opens instantly next time.
 */
import { isSignInRedirect } from "./auth/microsoft";
import type { XboxSession } from "./auth/xbox";
import { SignInError, XboxApiError } from "./errors";
import type { Store } from "./storage";
import { type Profile, XboxApi } from "./xbox/api";
import type { Title } from "./xbox/titles";

export const OVERVIEW_KEY = "overview";
/** How long a saved copy counts as fresh. After that it's still shown, while a new one loads. */
export const FRESH_FOR_MS = 5 * 60 * 1000;
export const EXPIRED_MESSAGE = "Your sign-in has run out. Please sign in again.";

/** Your profile and games, as saved on this device. */
export interface Overview {
  xuid: string;
  profile: Profile;
  titles: Title[];
  fetchedAt: number; // ms since 1970
}

export type AppState =
  | { kind: "loading" }
  | { kind: "signed-out"; message?: string }
  | { kind: "signed-in"; overview: Overview }
  | { kind: "failed"; message: string };

/** Your sign-in plus your saved games. */
export class Library {
  constructor(
    readonly session: XboxSession,
    private readonly store: Store,
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  /** The saved copy, if it belongs to whoever is signed in. */
  async saved(xuid: string): Promise<Overview | undefined> {
    const saved = await this.store.get<Overview>(OVERVIEW_KEY);
    return saved?.xuid === xuid ? saved : undefined;
  }

  isFresh(overview: Overview): boolean {
    return this.now() - overview.fetchedAt < FRESH_FOR_MS;
  }

  /** A new copy from Xbox, saved for next time. Null if you need to sign in. */
  async refresh(): Promise<Overview | null> {
    const credentials = await this.session.credentials();
    if (!credentials) return null;
    const api = new XboxApi(credentials, this.fetcher);
    const [profile, titles] = await Promise.all([api.profile(), api.titleHistory()]);
    const overview = { xuid: credentials.xuid, profile, titles, fetchedAt: this.now() };
    await this.store.set(OVERVIEW_KEY, overview);
    return overview;
  }

  /** Forgets the sign-in and everything saved with it. */
  async signOut(): Promise<void> {
    await this.store.delete(OVERVIEW_KEY);
    await this.session.signOut();
  }
}

export interface StartUp {
  library: Library;
  query: URLSearchParams;
  redirectUri: string;
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export async function startUp({
  library,
  query,
  redirectUri,
  sessionStorage,
}: StartUp): Promise<AppState> {
  try {
    if (isSignInRedirect(query)) {
      await library.session.microsoft.finishSignIn(query, redirectUri, sessionStorage);
    }
    const credentials = await library.session.credentials();
    if (!credentials) return { kind: "signed-out" };
    const saved = await library.saved(credentials.xuid);
    if (saved) return { kind: "signed-in", overview: saved };
    const overview = await library.refresh();
    return overview ? { kind: "signed-in", overview } : { kind: "signed-out" };
  } catch (error) {
    return explain(error, library);
  }
}

/**
 * What to show after something failed. A refused sign-in signs you out (so you can sign in
 * again); anything else is reported, and you stay signed in.
 */
export async function explain(
  error: unknown,
  library: Library,
): Promise<Exclude<AppState, { kind: "loading" | "signed-in" }>> {
  if (error instanceof SignInError) {
    await library.signOut();
    return { kind: "signed-out", message: error.message };
  }
  if (error instanceof XboxApiError && error.status === 401) {
    await library.signOut();
    return { kind: "signed-out", message: EXPIRED_MESSAGE };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { kind: "failed", message: `Something went wrong: ${message}` };
}
