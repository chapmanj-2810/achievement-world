/** Your preferences, kept on this device (and kept when you sign out). */
import type { Store } from "./storage";

export interface Settings {
  /** Otherwise locked secret achievements are hidden until clicked. */
  alwaysShowSecrets: boolean;
  /** "YYYY-MM", or "" if not given. Undated unlocks can't be earlier than this; without it,
   * the earliest dated unlock stands in. */
  firstXbox: string;
}

export const SETTINGS_KEY = "settings";
export const DEFAULT_SETTINGS: Settings = { alwaysShowSecrets: false, firstXbox: "" };
/** The earliest month the first-Xbox question accepts: the first Xbox came out in Nov 2001. */
export const EARLIEST_XBOX_MONTH = "2001-11";

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The start of a "YYYY-MM" month (ms since 1970), or undefined if it isn't one. */
export function parseMonth(value: string): number | undefined {
  const found = MONTH.exec(value.trim());
  return found ? Date.UTC(Number(found[1]), Number(found[2]) - 1, 1) : undefined;
}

/** A time as an <input type="month"> value: "2007-10". */
export function monthInput(time: number): string {
  const date = new Date(time);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Only known settings of the right type, so an old or mangled copy can't break the app.
 * A first-Xbox month that isn't one is dropped.
 */
export function cleanSettings(value: unknown): Settings {
  const given = (value ?? {}) as Partial<Record<keyof Settings, unknown>>;
  return {
    alwaysShowSecrets:
      typeof given.alwaysShowSecrets === "boolean"
        ? given.alwaysShowSecrets
        : DEFAULT_SETTINGS.alwaysShowSecrets,
    firstXbox:
      typeof given.firstXbox === "string" && parseMonth(given.firstXbox) !== undefined
        ? given.firstXbox.trim()
        : DEFAULT_SETTINGS.firstXbox,
  };
}

export async function loadSettings(store: Store): Promise<Settings> {
  return cleanSettings(await store.get<unknown>(SETTINGS_KEY));
}

export async function saveSettings(store: Store, settings: Settings): Promise<Settings> {
  const clean = cleanSettings(settings);
  await store.set(SETTINGS_KEY, clean);
  return clean;
}
