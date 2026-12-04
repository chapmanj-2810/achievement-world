/** Requests from the app, with "no connection" told apart from every other failure. */
import { OfflineError } from "./errors";

/**
 * `fetch`, but a request that couldn't reach its server (no signal, airplane mode) throws
 * an OfflineError, so the app can show what's saved instead of an error.
 */
export const connected: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new OfflineError();
  }
};
