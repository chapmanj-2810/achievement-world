/**
 * The site moved from achievement-world.pages.dev to achievementworld.app in December 2026.
 *
 * A browser keeps each address's data separately, so tags, settings and the hall of fame
 * saved at the old address don't appear at the new one by themselves. Visitors to the old
 * address with none of those go straight to the new one (their Xbox data just syncs again);
 * anyone with some is told how to bring it across with a backup.
 */
import { HALL_OF_FAME_KEY, HALL_OF_FAME_ORDER_KEY } from "./profile";
import { SETTINGS_KEY } from "./settings";
import type { Store } from "./storage";
import { TAGS_KEY } from "./tags";

export const SITE = "https://achievementworld.app";
const OLD_HOST = "achievement-world.pages.dev"; // not preview.achievement-world.pages.dev

export function isOldAddress(hostname: string): boolean {
  return hostname === OLD_HOST;
}

/** The same page at the new address. Nothing in the query: it's only ever a sign-in code. */
export function atNewAddress(where: { pathname: string; hash: string }): string {
  return `${SITE}${where.pathname}${where.hash}`;
}

/** Whether this browser holds anything of yours that Xbox can't give back. */
export async function hasOwnData(store: Store): Promise<boolean> {
  return (await store.keys()).some(
    (key) =>
      key === TAGS_KEY ||
      key === SETTINGS_KEY ||
      key.startsWith(HALL_OF_FAME_KEY) ||
      key.startsWith(HALL_OF_FAME_ORDER_KEY),
  );
}
