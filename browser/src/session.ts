/** What the app shows when it opens: finishing a sign-in, then loading your profile. */
import { isSignInRedirect } from "./auth/microsoft";
import type { XboxSession } from "./auth/xbox";
import { SignInError, XboxApiError } from "./errors";
import { type Profile, XboxApi } from "./xbox/api";

export type AppState =
  | { kind: "loading" }
  | { kind: "signed-out"; message?: string }
  | { kind: "signed-in"; profile: Profile }
  | { kind: "failed"; message: string };

export interface StartUp {
  session: XboxSession;
  query: URLSearchParams;
  redirectUri: string;
  sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  fetcher?: typeof fetch;
}

export async function startUp({
  session,
  query,
  redirectUri,
  sessionStorage,
  fetcher,
}: StartUp): Promise<AppState> {
  try {
    if (isSignInRedirect(query)) {
      await session.microsoft.finishSignIn(query, redirectUri, sessionStorage);
    }
    const credentials = await session.credentials();
    if (!credentials) return { kind: "signed-out" };
    return { kind: "signed-in", profile: await new XboxApi(credentials, fetcher).profile() };
  } catch (error) {
    if (error instanceof SignInError) {
      await session.signOut();
      return { kind: "signed-out", message: error.message };
    }
    if (error instanceof XboxApiError && error.status === 401) {
      await session.signOut();
      return { kind: "signed-out", message: "Your sign-in has run out. Please sign in again." };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "failed", message: `Something went wrong: ${message}` };
  }
}
