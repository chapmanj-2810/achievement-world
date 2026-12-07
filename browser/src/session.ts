/**
 * What the app shows when it opens (finishing a sign-in, then your games), and keeping
 * your games on this device so the app opens instantly next time.
 */
import { ARTWORK_KEY, ArtworkFinder } from "./artwork";
import { isSignInRedirect } from "./auth/microsoft";
import type { XboxSession } from "./auth/xbox";
import { type Backup, BackupError, makeBackup } from "./backup";
import { OfflineError, SignInError, XboxApiError } from "./errors";
import { type Goal, Hunt } from "./hunt";
import { Journal } from "./journal";
import { connected } from "./network";
import {
  type GameAchievement,
  HallOfFame,
  hasUnlocks,
  rarest,
  recent,
  SHOWCASE_SIZE,
  unlockTime,
} from "./profile";
import { loadSettings, parseMonth, type Settings, saveSettings } from "./settings";
import type { Store } from "./storage";
import { loadTags, mergeTags, saveTags, type Tags } from "./tags";
import {
  buildTimeline,
  buildTimelineSince,
  type Timeline,
  totalsFromTitles,
  unlockWindows,
} from "./timeline";
import type { Achievement, TitleDetails } from "./xbox/achievements";
import { type Profile, XboxApi } from "./xbox/api";
import { art, legacyMarketplaceImage, type Title } from "./xbox/titles";

export const OVERVIEW_KEY = "overview";
/** How long a saved copy counts as fresh. After that it's still shown, while a new one loads. */
export const FRESH_FOR_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * A game's achievements only change when its progress does (see progressOf), but their rarity
 * drifts, so lists showing rarity are re-checked: weekly for newer games, whose rarity still
 * moves, and monthly for Xbox 360 games, whose players are long settled.
 */
export const RARITY_FOR_MS = { modern: 7 * DAY_MS, xbox360: 30 * DAY_MS } as const;
/** Store descriptions and screenshots rarely change, so they're re-checked monthly. */
export const DETAILS_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const ACHIEVEMENTS_KEY = "achievements:";
const DETAILS_KEY = "details:";
const UNLOCKED_KEY = "unlocked:";
/** How many games to ask Xbox about at once: all ~90 load in seconds without being refused. */
export const PARALLEL_GAMES = 6;
/** Everything kept for whoever is signed in, forgotten when they sign out. Found artwork
 * isn't personal, but which games were looked up is. */
const SIGNED_IN_KEYS = [OVERVIEW_KEY, ACHIEVEMENTS_KEY, UNLOCKED_KEY, DETAILS_KEY, ARTWORK_KEY];
export const SCREENSHOT_WIDTH = 1600; // px: about twice the banner's height-cropped width
// 360 Marketplace backgrounds are 1280x720 JPEGs, 47-150 KB when they show real artwork.
// Skyrim's, black but for a small logo, is 16 KB: anything this small isn't worth showing.
export const MIN_MARKETPLACE_BACKGROUND_BYTES = 30_000;
export const EXPIRED_MESSAGE = "Your sign-in has run out. Please sign in again.";
export const OFFLINE_MESSAGE =
  "You're offline, and nothing is saved on this device yet. Connect to the internet and try again.";

interface Kept<T> {
  xuid: string;
  fetchedAt: number;
  progress?: string;
  value: T;
}

/**
 * What a game's progress is, so its kept achievements are dropped when it changes. The totals
 * are in it too, so achievements added to a game (new content) show without waiting.
 */
const progressOf = (title: Title) =>
  `${title.currentAchievements}/${title.currentGamerscore}/${title.totalAchievements}/${title.totalGamerscore}`;

/** How long a game's achievement list can be kept while it's shown with rarity. */
const rarityFor = (title: Title) => RARITY_FOR_MS[title.generation];

/** A game page's banner and description. The banner is a store screenshot if there is one. */
export interface GameDetails {
  description: string | undefined;
  bannerUrl: string | undefined;
}

/** Your progress over time, and how much of it Xbox could load. */
export interface Progress {
  timeline: Timeline;
  failedGames: number; // games Xbox couldn't load, so the totals miss their unlocks
  gamesWithUnlocks: number;
  firstXbox: number | undefined; // from your settings
  since: number | undefined; // where the timeline is exact from (undefined: all time)
}

/** What restoring a backup did. */
export interface Restored {
  settings: Settings;
  hallOfFame: GameAchievement[];
  added: number; // hall of fame entries added (the rest were already in)
  left: number; // left out because the hall of fame was full
  tags: Tags;
  tagged: number; // achievements that gained a tag
  hunt: Goal[];
  hunted: number; // goals added to your hunt (the rest were already in, or it was full)
}

/** Your profile and games, as saved on this device. */
export interface Overview {
  xuid: string;
  profile: Profile;
  titles: Title[];
  fetchedAt: number; // ms since 1970
}

/**
 * A new copy, but holding on to the games list showing now if Xbox sent the same one back.
 * Pages rebuild what they work out from the list when they're handed a different one (the
 * profile's rows and chart read every game), so an unchanged refresh mustn't look changed.
 */
export function keepingUnchanged(showing: AppState, next: Overview): Overview {
  if (showing.kind !== "signed-in") return next;
  const { titles } = showing.overview;
  const same =
    showing.overview.xuid === next.xuid &&
    titles.length === next.titles.length &&
    titles.every((title, i) => sameTitle(title, next.titles[i]));
  return same ? { ...next, titles } : next;
}

/** Every detail the same (a saved copy's keys may be in a different order). */
function sameTitle(a: Title, b: Title | undefined): boolean {
  if (!b) return false;
  const keys = Object.keys(a) as (keyof Title)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
  );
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
    private readonly fetcher: typeof fetch = connected,
    private readonly now: () => number = Date.now,
    private readonly artwork = new ArtworkFinder(store, fetcher, now),
  ) {}

  /** Games' unlocked achievements being fetched right now, so each is only asked for once. */
  private readonly loading = new Map<string, Promise<Achievement[]>>();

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

  /**
   * Every achievement in a game, kept until the game's progress changes, or for as long as
   * its rarity can be (a week, or a month for Xbox 360 games).
   */
  achievements(title: Title): Promise<Achievement[]> {
    return this.keptOrFetched(
      `${ACHIEVEMENTS_KEY}${title.titleId}`,
      title,
      rarityFor(title),
      (api) => api.achievements(title),
    );
  }

  /**
   * The achievements you've unlocked in a game, if they're already on this device: no Xbox
   * request. A card on the profile can show its achievement with these straight away while
   * the game's full list loads. They come first on the game's page, so the rest can follow.
   */
  async keptUnlocked(title: Title): Promise<Achievement[] | undefined> {
    const xuid = await this.session.savedXuid();
    if (!xuid) return undefined;
    for (const key of [ACHIEVEMENTS_KEY, UNLOCKED_KEY]) {
      const kept = await this.keptAchievements(`${key}${title.titleId}`, title, xuid);
      if (kept) return kept.value.filter((a) => a.isUnlocked);
    }
    return undefined;
  }

  /**
   * Just the achievements you've unlocked in a game, with their rarity, for the profile page.
   * Taken from the game's full list if that's kept; otherwise one smaller request, kept the
   * same way.
   */
  async unlocked(title: Title): Promise<Achievement[]> {
    const xuid = await this.xuid();
    const all = await this.keptAchievements(`${ACHIEVEMENTS_KEY}${title.titleId}`, title, xuid);
    if (all && this.isRecent(all, rarityFor(title))) return all.value.filter((a) => a.isUnlocked);
    try {
      return await this.inUnlockOrder(title, rarityFor(title));
    } catch (error) {
      if (all && error instanceof OfflineError) return all.value.filter((a) => a.isUnlocked);
      throw error;
    }
  }

  /**
   * The achievements you've unlocked in a game, newest first as Xbox lists them. Unlike
   * `unlocked`, never taken from the full list: for Xbox 360 games that's in the game's own
   * order, and the progress chart needs the unlock order. The profile asks for the same
   * games twice at once (rarest and progress), so each game is only fetched once.
   *
   * Without a limit, a kept list is used however old it is, as long as the game's progress
   * hasn't changed: which you've unlocked, and when, can't have changed either. That's all
   * the progress chart needs. Only rarity goes out of date, so `keptFor` is for when it's
   * shown (see rarityFor).
   */
  async inUnlockOrder(title: Title, keptFor = Number.POSITIVE_INFINITY): Promise<Achievement[]> {
    const key = `${UNLOCKED_KEY}${title.titleId}`;
    const xuid = await this.xuid();
    const kept = await this.keptAchievements(key, title, xuid);
    if (kept && this.isRecent(kept, keptFor)) return kept.value;
    let pending = this.loading.get(key);
    if (!pending) {
      pending = this.fetchedAndKept(key, title, xuid, kept, (api) =>
        api.unlockedAchievements(title),
      ).finally(() => this.loading.delete(key));
      this.loading.set(key, pending);
    }
    return pending;
  }

  /**
   * Your rarest achievements across every game. The first time, that's one request per
   * game (a few at a time); after that they're kept. Games Xbox can't load are left out.
   */
  async rarest(titles: readonly Title[]): Promise<GameAchievement[]> {
    await this.checkSignIn();
    const played = titles.filter(hasUnlocks);
    const unlocked = await inBatches(played, PARALLEL_GAMES, (title) =>
      this.unlocked(title).catch(() => []),
    );
    return rarest(played.map((title, i) => ({ title, unlocked: unlocked[i] ?? [] })));
  }

  /**
   * Your latest unlocks across every game. Nothing is unlocked in a game after you last
   * played it, so games are read most recently played first, a few at a time, and once the
   * row is full of unlocks newer than any game left could have, the rest are skipped. Uses
   * the same kept lists as the progress chart, so the two never fetch a game twice.
   */
  async recent(titles: readonly Title[]): Promise<GameAchievement[]> {
    await this.checkSignIn();
    // A game with no last-played date could hold anything, so it's read first.
    const playedAt = (title: Title) =>
      title.lastPlayed ? Date.parse(title.lastPlayed) : Number.POSITIVE_INFINITY;
    const played = titles.filter(hasUnlocks).sort((a, b) => playedAt(b) - playedAt(a));
    const read: { title: Title; unlocked: Achievement[] }[] = [];
    let shown: GameAchievement[] = [];
    for (let i = 0; i < played.length; i += PARALLEL_GAMES) {
      const batch = played.slice(i, i + PARALLEL_GAMES);
      const lists = await Promise.all(
        batch.map((t) => this.inUnlockOrder(t, rarityFor(t)).catch(() => [])),
      );
      read.push(...batch.map((title, j) => ({ title, unlocked: lists[j] ?? [] })));
      shown = recent(read);
      const next = played[i + PARALLEL_GAMES];
      const last = shown[SHOWCASE_SIZE - 1];
      if (next && last && unlockTime(last) >= playedAt(next)) break;
    }
    return shown;
  }

  /**
   * Your progress over time, from every game's unlocks (see timeline.ts). When you got
   * your first Xbox, if you've said in settings, is the earliest an undated unlock can be.
   * Games Xbox can't load are left out, and counted.
   *
   * Given `since`, only the games played since then are read (nothing is unlocked in a game
   * after you last played it), which is much quicker, and the totals are exact from then on.
   */
  async progress(titles: readonly Title[], since?: number): Promise<Progress> {
    await this.checkSignIn();
    const firstXbox = parseMonth((await this.settings()).firstXbox);
    const withUnlocks = titles.filter(hasUnlocks);
    const playedSince = (title: Title) =>
      since === undefined || !title.lastPlayed || Date.parse(title.lastPlayed) >= since;
    const played = withUnlocks.filter(playedSince);
    const skipped = withUnlocks.length - played.length;
    const lists = await inBatches(played, PARALLEL_GAMES, (title) =>
      this.inUnlockOrder(title).catch(() => undefined),
    );
    const games = played.flatMap((title, i) => {
      const achievements = lists[i];
      return achievements ? [{ title, achievements }] : [];
    });
    // Without a first Xbox, an undated unlock with no dated one before it in its game could
    // be as early as your first dated unlock anywhere, which could be in a game left out.
    // Then only the full history will do.
    const unbounded = unlockWindows(games, Number.NEGATIVE_INFINITY, this.now());
    const reachesBack = unbounded.some((g) => g.unlocks.some((u) => !Number.isFinite(u.earliest)));
    if (since !== undefined && skipped && firstXbox === undefined && reachesBack) {
      return this.progress(titles);
    }
    // With every game read, that's the full history anyway.
    const from = skipped ? since : undefined;
    const windows = unlockWindows(games, firstXbox, this.now());
    // Like the full timeline, games Xbox couldn't load are left out of the totals.
    const failed = new Set(played.filter((_, i) => !lists[i]));
    const counted = withUnlocks.filter((title) => !failed.has(title));
    return {
      timeline:
        from === undefined
          ? buildTimeline(windows)
          : buildTimelineSince(windows, totalsFromTitles(counted), from),
      failedGames: failed.size,
      gamesWithUnlocks:
        skipped + games.filter((g) => g.achievements.some((a) => a.isUnlocked)).length,
      firstXbox,
      since: from,
    };
  }

  /** Your settings. They're this device's, so they don't need you signed in. */
  settings(): Promise<Settings> {
    return loadSettings(this.store);
  }

  saveSettings(settings: Settings): Promise<Settings> {
    return saveSettings(this.store, settings);
  }

  /** Your achievement tags. Like your settings, they're this device's. */
  tags(): Promise<Tags> {
    return loadTags(this.store);
  }

  saveTags(tags: Tags): Promise<Tags> {
    return saveTags(this.store, tags);
  }

  /** Your settings, hall of fame, tags, hunt and journal, to save as a file. */
  async backup(): Promise<Backup> {
    const xuid = await this.xuid();
    const gamertag = (await this.saved(xuid))?.profile.gamertag ?? "";
    const hall = new HallOfFame(this.store, xuid);
    return makeBackup(
      xuid,
      gamertag,
      await this.settings(),
      await hall.entries(),
      await this.tags(),
      await new Hunt(this.store, xuid).goals(),
      await new Journal(this.store, xuid).entries(),
      this.now(),
    );
  }

  /**
   * Restores a backup: its settings replace yours, and its hall of fame, tags and hunt are
   * added to yours.
   * A hall of fame belongs to one Xbox account, so a backup only restores to that account.
   */
  async restore(backup: Backup): Promise<Restored> {
    const xuid = await this.xuid();
    if (backup.xuid !== xuid) {
      const whose = backup.gamertag ? `${backup.gamertag}'s` : "a different";
      throw new BackupError(
        `This backup is for ${whose} Xbox account. Sign in as them to restore it.`,
      );
    }
    const settings = await this.saveSettings(backup.settings);
    const { entries, added, left } = await new HallOfFame(this.store, xuid).restore(
      backup.hallOfFame,
    );
    const merged = mergeTags(await this.tags(), backup.tags);
    const tags = merged.added ? await this.saveTags(merged.tags) : merged.tags;
    const hunt = await new Hunt(this.store, xuid).restore(backup.hunt);
    await new Journal(this.store, xuid).restore(backup.journal);
    return {
      settings,
      hallOfFame: entries,
      added,
      left,
      tags,
      tagged: merged.added,
      hunt: hunt.goals,
      hunted: hunt.added,
    };
  }

  /** Your hunt: what you're going for next. */
  async hunt(): Promise<Hunt> {
    return new Hunt(this.store, await this.xuid());
  }

  /** Your hunt's journal, and what's moved on since you last looked. */
  async journal(): Promise<Journal> {
    return new Journal(this.store, await this.xuid());
  }

  /** Your hall of fame. */
  async hallOfFame(): Promise<HallOfFame> {
    return new HallOfFame(this.store, await this.xuid());
  }

  /** A game's kept achievements, if they're still for its progress (however old). */
  private async keptAchievements(
    key: string,
    title: Title,
    xuid: string,
  ): Promise<Kept<Achievement[]> | undefined> {
    const kept = await this.store.get<Kept<Achievement[]>>(key);
    if (kept?.xuid !== xuid || kept.progress !== progressOf(title)) return undefined;
    return kept;
  }

  private isRecent(kept: Kept<unknown>, keptFor: number): boolean {
    return this.now() - kept.fetchedAt < keptFor;
  }

  /** The kept copy if it's recent enough; otherwise a new one from Xbox, or the old copy offline. */
  private async keptOrFetched(
    key: string,
    title: Title,
    keptFor: number,
    fetch: (api: XboxApi) => Promise<Achievement[]>,
  ): Promise<Achievement[]> {
    const xuid = await this.xuid();
    const kept = await this.keptAchievements(key, title, xuid);
    if (kept && this.isRecent(kept, keptFor)) return kept.value;
    return this.fetchedAndKept(key, title, xuid, kept, fetch);
  }

  /** A new copy from Xbox, kept for next time. Offline, the old copy if there is one. */
  private async fetchedAndKept(
    key: string,
    title: Title,
    xuid: string,
    kept: Kept<Achievement[]> | undefined,
    fetch: (api: XboxApi) => Promise<Achievement[]>,
  ): Promise<Achievement[]> {
    try {
      const { api } = await this.api();
      const value = await fetch(api);
      await this.store.set(key, {
        xuid,
        fetchedAt: this.now(),
        progress: progressOf(title),
        value,
      } satisfies Kept<Achievement[]>);
      return value;
    } catch (error) {
      if (kept && error instanceof OfflineError) return kept.value;
      throw error;
    }
  }

  /**
   * A game's description and banner. The banner is a store screenshot; for delisted Xbox
   * 360 games, the old Marketplace's background; else art found by name (see artwork.ts).
   * These are nice-to-haves, so this never fails: anything
   * that couldn't load is left out, and tried again next time.
   */
  async details(title: Title): Promise<GameDetails> {
    const key = `${DETAILS_KEY}${title.titleId}`;
    const none = { description: undefined, bannerUrl: undefined };
    let xuid: string;
    try {
      xuid = await this.xuid();
    } catch {
      return none;
    }
    const stored = await this.store.get<Kept<GameDetails>>(key);
    const kept = stored?.xuid === xuid ? stored : undefined;
    if (kept && this.now() - kept.fetchedAt < DETAILS_FOR_MS) return kept.value;
    let api: XboxApi;
    try {
      ({ api } = await this.api());
    } catch {
      return kept?.value ?? none; // offline, say: the older copy will do
    }

    let complete = true;
    let store: TitleDetails = { description: undefined, screenshotUrl: undefined };
    try {
      store = await api.titleDetails(title.titleId);
    } catch {
      complete = false;
    }
    let bannerUrl = art(store.screenshotUrl, SCREENSHOT_WIDTH);
    // Delisted Xbox 360 games have no store screenshots: use the 360 Marketplace's official
    // background, unless it's missing or nearly empty.
    if (!bannerUrl && title.generation === "xbox360") {
      const background = art(legacyMarketplaceImage(title.titleId, "background.jpg"), 0);
      try {
        if (background && (await this.isWorthShowing(background))) bannerUrl = background;
      } catch {
        complete = false;
      }
    }
    // Failing that, search other stores and Wikipedia by name.
    if (!bannerUrl) {
      try {
        bannerUrl = art(await this.artwork.find(title.name), SCREENSHOT_WIDTH);
      } catch {
        complete = false;
      }
    }
    const details = { description: store.description, bannerUrl };
    if (!complete && kept) return kept.value; // the older copy was complete
    if (complete) {
      await this.store.set(key, {
        xuid,
        fetchedAt: this.now(),
        value: details,
      } satisfies Kept<GameDetails>);
    }
    return details;
  }

  private async isWorthShowing(imageUrl: string): Promise<boolean> {
    const response = await this.fetcher(imageUrl);
    if (response.status === 404) return false;
    if (!response.ok) throw new Error(`Image check failed (${response.status}).`);
    return (await response.blob()).size >= MIN_MARKETPLACE_BACKGROUND_BYTES;
  }

  /** Whose data to use: the signed-in account, without needing a connection. */
  private async xuid(): Promise<string> {
    return (await this.session.savedXuid()) ?? (await this.api()).xuid;
  }

  /** Fails once, clearly, if you need to sign in again. Offline, what's kept is used. */
  private async checkSignIn(): Promise<void> {
    try {
      await this.api();
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
    }
  }

  private async api(): Promise<{ api: XboxApi; xuid: string }> {
    const credentials = await this.session.credentials();
    if (!credentials) throw new XboxApiError("sign-in", 401);
    return { api: new XboxApi(credentials, this.fetcher), xuid: credentials.xuid };
  }

  /** Forgets the sign-in and everything saved with it. */
  async signOut(): Promise<void> {
    const keys = await this.store.keys();
    const mine = keys.filter((key) => SIGNED_IN_KEYS.some((start) => key.startsWith(start)));
    await Promise.all(mine.map((key) => this.store.delete(key)));
    await this.session.signOut();
  }
}

/** Runs `work` on every item, at most `size` at a time, keeping the results in order. */
async function inBatches<T, R>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return results;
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
      await library.session.finishSignIn(query, redirectUri, sessionStorage);
    }
    // Your saved games show straight away, even offline; App refreshes them if they're old.
    const known = await library.session.savedXuid();
    const kept = known ? await library.saved(known) : undefined;
    if (kept) return { kind: "signed-in", overview: kept };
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
  if (error instanceof OfflineError) return { kind: "failed", message: OFFLINE_MESSAGE };
  if (error instanceof XboxApiError && error.status === 401) {
    await library.signOut();
    return { kind: "signed-out", message: EXPIRED_MESSAGE };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { kind: "failed", message: `Something went wrong: ${message}` };
}
