import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { beginSignIn } from "../auth/microsoft";
import type { Backup } from "../backup";
import { OfflineError } from "../errors";
import { type GameFilters, NO_FILTERS } from "../games";
import { type Goal, goalKey, moved, noteHuntOrder } from "../hunt";
import { atNewAddress, isOldAddress } from "../moved";
import { type GameAchievement, noteOrder } from "../profile";
import {
  type AppState,
  EXPIRED_MESSAGE,
  explain,
  keepingUnchanged,
  type Library,
  type Overview,
} from "../session";
import { DEFAULT_SETTINGS, type Settings } from "../settings";
import { type Tags, tagsOf, withTag } from "../tags";
import type { Achievement } from "../xbox/achievements";
import type { Profile } from "../xbox/api";
import type { Title } from "../xbox/titles";
import { AboutPage } from "./AboutPage";
import { Icon } from "./components";
import { GamePage, type TagControls } from "./GamePage";
import { GamesPage } from "./GamesPage";
import { type HuntControls, HuntPage } from "./HuntPage";
import { type HallOfFameControls, ProfilePage } from "./ProfilePage";
import { SettingsPage } from "./SettingsPage";
import { SignInPage } from "./SignInPage";

const savedAt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

type SettingsPageProps = Parameters<typeof SettingsPage>[0];

const TOAST_MS = 4000;

function TopBar({
  profile,
  path,
  refreshing,
  offline,
  onRefresh,
  onSignOut,
  onSignIn,
}: {
  profile?: Profile;
  path: string;
  refreshing: boolean;
  offline: boolean;
  onRefresh: () => void;
  onSignOut: () => void;
  onSignIn?: (() => void) | undefined; // signed out: a button to sign in
}) {
  return (
    <header class={`topbar${profile ? "" : " is-signed-out"}`}>
      <a class="brand" href="/">
        <Icon name="trophy" className="brand-icon" />
        <span class="brand-name">Achievement World</span>
      </a>
      {profile && (
        <nav class="topnav" aria-label="Main">
          <a href="/profile" aria-current={path === "/profile" ? "page" : undefined}>
            Profile
          </a>
          <a
            href="/"
            aria-current={path === "/" || path.startsWith("/games/") ? "page" : undefined}
          >
            Games
          </a>
          <a href="/hunt" aria-current={path === "/hunt" ? "page" : undefined}>
            Hunt
          </a>
        </nav>
      )}
      {profile && (
        <div class="topbar-actions">
          <a class="profile" href="/profile" title="Your profile">
            {profile.gamerpicUrl && (
              <img class="gamerpic" src={profile.gamerpicUrl} alt="" width={32} height={32} />
            )}
            <span class="gamertag">{profile.gamertag}</span>
          </a>
          <a
            class="button-quiet"
            href="/settings"
            aria-current={path === "/settings" ? "page" : undefined}
          >
            Settings
          </a>
          <button
            class={`button-quiet icon-button${refreshing ? " is-spinning" : ""}`}
            type="button"
            aria-label="Refresh"
            aria-busy={refreshing}
            onClick={onRefresh}
            disabled={refreshing || offline}
            title={offline ? "You're offline" : refreshing ? "Refreshing…" : "Refresh"}
          >
            <Icon name="refresh" />
          </button>
          <button class="button-quiet" type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      )}
      {!profile && onSignIn && (
        <div class="topbar-actions">
          <button class="button-quiet" type="button" onClick={onSignIn} disabled={offline}>
            Sign in
          </button>
        </div>
      )}
    </header>
  );
}

export function redirectUri(): string {
  return `${location.origin}/`;
}

/**
 * The current page, from the address bar. Links within the site change it without reloading,
 * and Back returns to where you were on the page.
 */
function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  const scrollTo = useRef<number | null>(null);

  useEffect(() => {
    history.scrollRestoration = "manual";
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest("a");
      if (!link || link.origin !== location.origin || link.target || link.hasAttribute("download"))
        return;
      event.preventDefault();
      if (link.pathname === location.pathname) return;
      history.replaceState({ scroll: window.scrollY }, "");
      // A #achievement-… part says which achievement to scroll to (see GamePage).
      history.pushState(null, "", link.pathname + link.hash);
      scrollTo.current = 0;
      setPath(link.pathname);
    };
    const onPopState = (event: PopStateEvent) => {
      scrollTo.current = (event.state as { scroll?: number } | null)?.scroll ?? 0;
      setPath(location.pathname);
    };
    document.addEventListener("click", onClick);
    addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("click", onClick);
      removeEventListener("popstate", onPopState);
    };
  }, []);

  useLayoutEffect(() => {
    if (scrollTo.current === null) return;
    window.scrollTo(0, scrollTo.current);
    scrollTo.current = null;
  }, [path]);

  return path;
}

/**
 * Whether you're offline: the browser says so, or a request just couldn't get through
 * (Wi-Fi with no internet looks online to the browser). Back online clears it.
 */
function useOffline(): [boolean, () => void] {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const online = () => setOffline(false);
    const offline = () => setOffline(true);
    addEventListener("online", online);
    addEventListener("offline", offline);
    return () => {
      removeEventListener("online", online);
      removeEventListener("offline", offline);
    };
  }, []);
  return [offline, useCallback(() => setOffline(true), [])];
}

/** A picture that can't load (offline, and never seen) leaves a gap, not a broken image. */
function useMissingPictures() {
  useEffect(() => {
    const onError = (event: Event) => {
      if (event.target instanceof HTMLImageElement) event.target.classList.add("is-missing");
    };
    document.addEventListener("error", onError, true); // errors don't bubble: catch them on the way down
    return () => document.removeEventListener("error", onError, true);
  }, []);
}

/** Dropdown menus close when you click elsewhere or press Escape. */
function useMenusClose() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      for (const menu of document.querySelectorAll<HTMLDetailsElement>("[data-menu][open]")) {
        if (!menu.contains(event.target as Node)) menu.open = false;
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      for (const menu of document.querySelectorAll<HTMLDetailsElement>("[data-menu][open]")) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
}

function Page({
  library,
  path,
  overview,
  filters,
  onFilters,
  hallOfFame,
  hunt,
  tags,
  settings,
  onSaveSettings,
  onRestore,
}: {
  library: Library;
  path: string;
  overview: Overview;
  filters: GameFilters;
  onFilters: (filters: GameFilters) => void;
  hallOfFame: HallOfFameControls;
  hunt: HuntControls;
  tags: TagControls;
  settings: Settings;
  onSaveSettings: (settings: Settings) => Promise<void>;
  onRestore: SettingsPageProps["onRestore"];
}) {
  const gameId = /^\/games\/([^/]+)$/.exec(path)?.[1];
  const title = gameId ? overview.titles.find((t) => t.titleId === gameId) : undefined;
  const isProfile = path === "/profile";
  const isSettings = path === "/settings";
  const isHunt = path === "/hunt";
  const heading = gameId
    ? (title?.name ?? "Game")
    : isProfile
      ? overview.profile.gamertag
      : isSettings
        ? "Settings"
        : isHunt
          ? "Hunt"
          : "Games";
  useEffect(() => {
    document.title = `${heading} · Achievement World`;
  }, [heading]);
  if (gameId) {
    return (
      <GamePage
        title={title}
        library={library}
        hallOfFame={hallOfFame}
        hunt={hunt}
        tags={tags}
        showSecrets={settings.alwaysShowSecrets}
      />
    );
  }
  if (isHunt) {
    return (
      <HuntPage
        overview={overview}
        library={library}
        hunt={hunt}
        showSecrets={settings.alwaysShowSecrets}
      />
    );
  }
  if (isSettings) {
    return (
      <SettingsPage
        settings={settings}
        onSave={onSaveSettings}
        onBackup={() => library.backup()}
        onRestore={onRestore}
      />
    );
  }
  if (isProfile) {
    return <ProfilePage overview={overview} library={library} hallOfFame={hallOfFame} />;
  }
  return <GamesPage titles={overview.titles} filters={filters} onFilters={onFilters} />;
}

export function App({ library, initial }: { library: Library; initial: Promise<AppState> }) {
  const [state, setState] = useState<AppState>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [filters, setFilters] = useState<GameFilters>(NO_FILTERS);
  const [hallEntries, setHallEntries] = useState<GameAchievement[]>();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [tagged, setTagged] = useState<Tags>({});
  const [goals, setGoals] = useState<Goal[]>();
  const path = usePath();
  const [offline, wentOffline] = useOffline();
  useMenusClose();
  useMissingPictures();

  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  /** Fetch a new copy from Xbox. A failure keeps what's showing and says so. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const overview = await library.refresh();
      setState((showing) =>
        overview
          ? { kind: "signed-in", overview: keepingUnchanged(showing, overview) }
          : { kind: "signed-out", message: EXPIRED_MESSAGE },
      );
    } catch (error) {
      if (error instanceof OfflineError) {
        wentOffline();
        showToast("You're offline, so your games can't refresh.");
        return;
      }
      const outcome = await explain(error, library);
      if (outcome.kind === "failed")
        showToast(outcome.message.replace("Something went wrong", "Couldn't refresh"));
      else setState(outcome);
    } finally {
      setRefreshing(false);
    }
  }, [library, showToast, wentOffline]);

  useEffect(() => {
    initial.then((first) => {
      setState(first);
      // A saved copy shows straight away; if it's a few minutes old, a new one loads behind it.
      if (first.kind === "signed-in" && !library.isFresh(first.overview) && navigator.onLine)
        refresh();
    });
  }, [initial, library, refresh]);

  // Back online: catch up, if what's showing is old. (Only when the connection changes.)
  const stale = state.kind === "signed-in" && !library.isFresh(state.overview);
  const catchUp = useRef(() => {});
  catchUp.current = () => {
    if (stale && !refreshing) refresh();
  };
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline) catchUp.current();
    wasOffline.current = offline;
  }, [offline]);

  // Your settings are this device's, so they load whether or not you're signed in.
  useEffect(() => {
    library.settings().then(setSettings, () => {});
  }, [library]);
  const saveSettings = useCallback(
    async (changed: Settings) => setSettings(await library.saveSettings(changed)),
    [library],
  );
  const restore = useCallback(
    async (backup: Backup) => {
      const restored = await library.restore(backup);
      setSettings(restored.settings);
      setHallEntries(restored.hallOfFame);
      setTagged(restored.tags);
      setGoals(restored.hunt);
      return restored;
    },
    [library],
  );

  // Your tags: this device's, like your settings. Each change shows at once and is saved
  // behind it, one save after another so quick changes can't overwrite each other.
  useEffect(() => {
    library.tags().then(setTagged, () => {});
  }, [library]);
  const tagSaves = useRef(Promise.resolve());
  const tags = useMemo<TagControls>(
    () => ({
      of: (titleId, achievementId) => tagsOf(tagged, titleId, achievementId),
      toggle: (titleId, achievementIds, tag, on) => {
        const updated = achievementIds.reduce(
          (all, achievementId) => withTag(all, titleId, achievementId, tag, on),
          tagged,
        );
        setTagged(updated);
        tagSaves.current = tagSaves.current
          .then(() => library.saveTags(updated))
          .then(
            () => {},
            () => {
              setTagged(tagged);
              showToast("Couldn't save your tags. Try again.");
            },
          );
      },
    }),
    [tagged, library, showToast],
  );

  // Your hall of fame: loaded once you're signed in (and again for whoever's signed in,
  // should that change), and changed from any page.
  const xuid = state.kind === "signed-in" ? state.overview.xuid : undefined;
  useEffect(() => {
    if (!xuid) return;
    setHallEntries(undefined);
    library
      .hallOfFame()
      .then((hall) => hall.entries())
      .then(setHallEntries, () => setHallEntries([]));
  }, [xuid, library]);
  const hallSaves = useRef(Promise.resolve());
  const [hallSaving, setHallSaving] = useState(0); // moves still being saved
  const hallOfFame = useMemo<HallOfFameControls>(() => {
    const change = async (work: () => Promise<GameAchievement[]>, message: string) => {
      try {
        setHallEntries(await work());
        showToast(message);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Something went wrong. Try again.");
      }
    };
    return {
      entries: hallEntries,
      saving: hallSaving > 0,
      has: (titleId, achievementId) =>
        hallEntries?.some((e) => e.titleId === titleId && e.achievement.id === achievementId) ??
        false,
      add: (title: Title, achievement: Achievement) =>
        change(
          async () => (await library.hallOfFame()).add(title, achievement),
          `Added “${achievement.name}” to your hall of fame.`,
        ),
      // Shown in its new place straight away, then saved; put back if saving fails.
      move: async (from, to) => {
        const before = hallEntries;
        const entry = before?.[from];
        if (!before || !entry) return;
        const after = [...before];
        after.splice(from, 1);
        after.splice(to, 0, entry);
        setHallEntries(after);
        if (xuid) noteOrder(xuid, after); // kept at once, should a reload cut the save off
        // Saved one after another, so quick moves can't overwrite each other.
        const save = hallSaves.current.then(async () =>
          (await library.hallOfFame()).move(entry.titleId, entry.achievement.id, to),
        );
        hallSaves.current = save.then(
          () => {},
          () => {},
        );
        setHallSaving((n) => n + 1);
        try {
          await save;
        } catch {
          setHallEntries(before);
          showToast("Couldn't save the new order. Try again.");
        } finally {
          setHallSaving((n) => n - 1);
        }
      },
      remove: (titleId, achievementId) =>
        change(
          async () => (await library.hallOfFame()).remove(titleId, achievementId),
          "Removed from your hall of fame.",
        ),
    };
  }, [hallEntries, hallSaving, library, showToast, xuid]);

  // Your hunt: like your hall of fame, loaded for whoever's signed in and changed from any page.
  useEffect(() => {
    if (!xuid) return;
    setGoals(undefined);
    library
      .hunt()
      .then((hunt) => hunt.goals())
      .then(setGoals, () => setGoals([]));
  }, [xuid, library]);
  const huntSaves = useRef(Promise.resolve());
  const [huntSaving, setHuntSaving] = useState(0); // moves still being saved
  const hunt = useMemo<HuntControls>(() => {
    const change = async (work: () => Promise<Goal[]>, message: string) => {
      try {
        setGoals(await work());
        showToast(message);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Something went wrong. Try again.");
      }
    };
    return {
      goals,
      saving: huntSaving > 0,
      has: (key) => goals?.some((g) => goalKey(g) === key) ?? false,
      add: (goal) =>
        change(
          async () => (await library.hunt()).add(goal),
          // A secret you've not asked to see keeps its name hidden here too.
          goal.kind === "achievement" &&
            goal.achievement.isSecret &&
            !goal.achievement.isUnlocked &&
            !settings.alwaysShowSecrets
            ? "Added a secret achievement to your hunt."
            : `Added “${goal.kind === "game" ? goal.name : goal.achievement.name}” to your hunt.`,
        ),
      // Shown in its new place straight away, then saved; put back if saving fails.
      move: async (key, to) => {
        const before = goals;
        if (!before) return;
        const after = moved(before, key, to);
        setGoals(after);
        if (xuid) noteHuntOrder(xuid, after); // kept at once, should a reload cut the save off
        // Saved one after another, so quick moves can't overwrite each other.
        const save = huntSaves.current.then(async () => (await library.hunt()).move(key, to));
        huntSaves.current = save.then(
          () => {},
          () => {},
        );
        setHuntSaving((n) => n + 1);
        try {
          await save;
        } catch {
          setGoals(before);
          showToast("Couldn't save the new order. Try again.");
        } finally {
          setHuntSaving((n) => n - 1);
        }
      },
      remove: (key) =>
        change(async () => (await library.hunt()).remove(key), "Removed from your hunt."),
    };
  }, [goals, huntSaving, library, showToast]);

  const [signingIn, setSigningIn] = useState(false);
  const signIn = async () => {
    setSigningIn(true);
    location.assign(await beginSignIn(redirectUri(), sessionStorage));
  };

  const signOut = async () => {
    await library.signOut();
    // The pictures you've seen, kept for offline use (see public/sw.js): which games you
    // play is yours, like the rest.
    await globalThis.caches?.delete("pictures").catch(() => {});
    setFilters(NO_FILTERS);
    setHallEntries(undefined);
    setGoals(undefined);
    setState({ kind: "signed-out" });
  };

  let content: ComponentChildren;
  const landing = path !== "/about" && state.kind === "signed-out";
  if (path === "/about") content = <AboutPage />;
  else if (state.kind === "loading") content = <p class="muted">Loading your games…</p>;
  else if (state.kind === "signed-out")
    content = (
      <SignInPage busy={signingIn} offline={offline} message={state.message} onSignIn={signIn} />
    );
  else if (state.kind === "failed")
    content = (
      <p class="error" role="alert">
        {state.message}
      </p>
    );
  else
    content = (
      <Page
        library={library}
        path={path}
        overview={state.overview}
        filters={filters}
        onFilters={setFilters}
        hallOfFame={hallOfFame}
        hunt={hunt}
        tags={tags}
        settings={settings}
        onSaveSettings={saveSettings}
        onRestore={restore}
      />
    );

  return (
    <>
      <TopBar
        {...(state.kind === "signed-in" ? { profile: state.overview.profile } : {})}
        path={path}
        refreshing={refreshing}
        offline={offline}
        onRefresh={refresh}
        onSignOut={signOut}
        onSignIn={state.kind === "signed-out" ? signIn : undefined}
      />
      {isOldAddress(location.hostname) && (
        <p class="offline-note moved-note" role="status">
          Achievement World has moved to <a href={atNewAddress(location)}>achievementworld.app</a>.
          To bring your tags, settings, hall of fame and hunt, make a backup in{" "}
          <a href="/settings">Settings</a> here, then restore it there.
        </p>
      )}
      {offline && state.kind === "signed-in" && (
        <p class="offline-note" role="status">
          <Icon name="offline" />
          You're offline. Showing what's saved on this device, from{" "}
          {savedAt.format(state.overview.fetchedAt)}.
        </p>
      )}
      {/* The sign-in page runs edge to edge, and sets its own widths. */}
      <main class={landing ? undefined : "container"}>{content}</main>
      {path !== "/about" && state.kind !== "loading" && (
        <footer class="site-footer container muted">
          {/* The sign-in page says so already, in the notice its game art needs. */}
          {!landing && "Not affiliated with Microsoft or Xbox. "}
          <a href="/about">About and privacy</a>
        </footer>
      )}
      <div class="toast" role="status" aria-live="polite" hidden={!toast}>
        {toast}
      </div>
    </>
  );
}
