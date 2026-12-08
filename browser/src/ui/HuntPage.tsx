/**
 * The hunt page: what you're going for next, as a journey. The first goal still to finish is
 * the stop you're on; the rest lie ahead, in your order; finished ones are stamped behind you.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  achievementGoal,
  achievementGoalKey,
  CHECKPOINTS,
  checkpointsOf,
  type GameGoal,
  type Goal,
  type GoalProgress,
  gameGoal,
  gameGoalKey,
  placeAmong,
  progressOf,
  storeGameGoal,
  titleFinder,
  unplayedTitle,
} from "../hunt";
import {
  daysOf,
  entryId,
  type JournalEntry,
  journalDays,
  type Line,
  linesOf,
  reachedAt,
  type Seen,
} from "../journal";
import { type Library, type Overview, SCREENSHOT_WIDTH } from "../session";
import {
  isProductId,
  type StoreGame,
  sameName,
  searchStore,
  storePage,
  storeTitle,
} from "../storeGames";
import { type Achievement, formatPercent, rarity } from "../xbox/achievements";
import { art, isCompleted, TILE_ART_WIDTH, type Title } from "../xbox/titles";
import {
  AchievementIcon,
  achievementHref,
  Completed,
  formatDate,
  formatNumber,
  Gamerscore,
  Icon,
  MenuIconAction,
  MenuRow,
  Meter,
  RarityBadge,
  scrolling,
  useMediaQuery,
} from "./components";
import type { Loaded } from "./GamePage";
import { useDragReorder } from "./useDragReorder";

/** Your hunt, and changing it. Goals are undefined until loaded. */
export interface HuntControls {
  goals: Goal[] | undefined;
  /** A new order is still being saved. */
  saving: boolean;
  has: (key: string) => boolean;
  add: (goal: Goal) => Promise<void>;
  remove: (key: string) => Promise<void>;
  /** Moves a goal to place `to` in the whole list (0 is first). */
  move: (key: string, to: number) => Promise<void>;
}

/** "Hunt" or "Remove from hunt", as a button or a menu item. Closes its menu once done. */
export function HuntButton({
  hunting,
  onToggle,
  className = "menu-item",
  label,
  what,
}: {
  hunting: boolean;
  onToggle: () => Promise<void>;
  className?: string;
  label?: string; // what screen readers hear instead, e.g. "Add Halo Infinite to your hunt"
  what?: string; // said after "Hunt" for screen readers, e.g. "this game"
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      class={className}
      disabled={busy}
      aria-label={label}
      onClick={async (event) => {
        const menu = event.currentTarget.closest<HTMLDetailsElement>("[data-menu]");
        setBusy(true);
        try {
          await onToggle();
        } finally {
          setBusy(false);
          if (menu) menu.open = false;
        }
      }}
    >
      <span>
        <Icon name={hunting ? "cross" : "target"} />
        {hunting ? (
          "Remove from hunt"
        ) : (
          <>Hunt{what && <span class="visually-hidden"> {what}</span>}</>
        )}
      </span>
    </button>
  );
}

/** Marks an achievement that's on your hunt. */
export function HuntingBadge() {
  return (
    <span class="badge badge-hunting">
      <Icon name="target" />
      Hunting
    </span>
  );
}

// --- Pieces of a goal -------------------------------------------------------------------

const nameOf = (p: GoalProgress) => (p.kind === "game" ? p.goal.name : p.achievement.name);

/**
 * Where a goal links to: its game, or the achievement on its game's page. A game you haven't
 * played has no page here yet, so it links to its page on the Xbox website.
 */
const hrefOf = (p: GoalProgress) => {
  if (p.kind === "achievement") return achievementHref(p.goal.titleId, p.achievement.id);
  if (!p.title && p.goal.productId) return storePage(p.goal.productId);
  return `/games/${p.title?.titleId ?? p.goal.titleId}`;
};

/** A locked secret you've not asked to see: its name and description stay hidden. */
const isHiddenSecret = (p: GoalProgress, showSecrets: boolean) =>
  p.kind === "achievement" && p.achievement.isSecret && !p.achievement.isUnlocked && !showSecrets;

function shownName(p: GoalProgress, showSecrets: boolean) {
  return isHiddenSecret(p, showSecrets) ? "Secret achievement" : nameOf(p);
}

/**
 * A goal's game, for its backdrop: the one you've played, or the one you added.
 * Achievement goals in a game you've not played have nothing to look up.
 */
function gameOf(p: GoalProgress): Title | undefined {
  return p.title ?? (p.kind === "game" ? unplayedTitle(p.goal) : undefined);
}

/** A backdrop: the game's screenshot (as on its page), or failing that its box art, blurred. */
interface Backdrop {
  url: string;
  blurred: boolean;
}

/**
 * The backdrops for the goals shown, by title ID, loaded one at a time in the order shown.
 * They're the game pages' banners, kept on the device for a month, so quick after once.
 */
function useBackdrops(library: Library, shown: readonly GoalProgress[]) {
  const [backdrops, setBackdrops] = useState<ReadonlyMap<string, Backdrop>>(new Map());
  const games = new Map<string, Title>();
  for (const p of shown) {
    const title = gameOf(p);
    if (title) games.set(title.titleId, title);
  }
  const key = [...games.keys()].join(",");
  useEffect(() => {
    let current = true;
    (async () => {
      for (const [id, title] of games) {
        const { bannerUrl } = await library.details(title);
        const boxArt = art(title.imageUrl, TILE_ART_WIDTH);
        const url = bannerUrl ?? boxArt;
        if (!current) return;
        if (url) setBackdrops((before) => new Map(before).set(id, { url, blurred: !bannerUrl }));
      }
    })();
    return () => {
      current = false;
    };
  }, [library, key]);
  return backdrops;
}

const ROW_BACKDROP_WIDTH = 800; // px: the picture shows across a row's right half

/** Store art can be asked for at any size: a row's backdrop needs only half a banner's. */
function sized(url: string, width: number): string {
  const parsed = new URL(url, location.href);
  if (!parsed.searchParams.has("w")) return url;
  parsed.searchParams.set("w", String(width));
  return parsed.toString();
}

/**
 * A goal's game screenshot, washed out behind its card so the words on top stay readable.
 * It fades in once loaded, and is left out if it won't load.
 */
function TileBackdrop({ backdrop, width }: { backdrop: Backdrop | undefined; width: number }) {
  // Which picture loaded or failed, so a new one starts hidden again.
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const url = backdrop && sized(backdrop.url, width);
  if (!backdrop || !url || failed === url) return null;
  return (
    <span
      class={`tile-backdrop${backdrop.blurred ? " is-blurred" : ""}${loaded === url ? " is-loaded" : ""}`}
      aria-hidden="true"
    >
      <img
        src={url}
        alt=""
        decoding="async"
        // A picture already in the browser's cache may be complete before this is listening.
        ref={(img) => {
          if (img?.complete && img.naturalWidth > 0 && loaded !== url) setLoaded(url);
        }}
        onLoad={() => setLoaded(url)}
        onError={() => setFailed(url)}
      />
    </span>
  );
}

function GoalPicture({ progress, width }: { progress: GoalProgress; width: number }) {
  if (progress.kind === "game") {
    const url = art(progress.title?.imageUrl ?? progress.goal.imageUrl, width);
    return <AchievementIcon url={url} fallback="gamepad" />;
  }
  return <AchievementIcon url={progress.achievement.iconUrl} />;
}

/**
 * A game's figures. Xbox's game list often says newer games have no achievements at all, so
 * the counts come from the game's own list once it's loaded (as on its page).
 */
interface Counts {
  unlocked: number | undefined; // undefined until the list is loaded (or Xbox says)
  count: number | undefined;
  earned: number;
  total: number;
}

function countsOf(title: Title, list: readonly Achievement[] | undefined): Counts {
  if (!list) {
    const known = title.totalAchievements > 0;
    return {
      unlocked: known ? title.currentAchievements : undefined,
      count: known ? title.totalAchievements : undefined,
      earned: title.currentGamerscore,
      total: title.totalGamerscore,
    };
  }
  const unlocked = list.filter((a) => a.isUnlocked);
  return {
    unlocked: unlocked.length,
    count: list.length,
    earned: unlocked.reduce((sum, a) => sum + a.gamerscore, 0),
    total: list.reduce((sum, a) => sum + a.gamerscore, 0),
  };
}

/** "12 / 40 achievements" and "[G] 250 / 1,000". */
function GameFigures({ counts }: { counts: Counts }) {
  return (
    <p class="figures">
      {counts.count !== undefined && counts.unlocked !== undefined && (
        <span>
          <strong>{formatNumber(counts.unlocked)}</strong> / {formatNumber(counts.count)}{" "}
          achievements
        </span>
      )}
      <Gamerscore value={counts.earned} total={counts.total} className="gs muted" />
    </p>
  );
}

/** What's left: "28 achievements and 750 gamerscore to go", or just the gamerscore. */
function leftIn(counts: Counts): string {
  const gamerscore = counts.total - counts.earned;
  const achievements =
    counts.count !== undefined && counts.unlocked !== undefined
      ? counts.count - counts.unlocked
      : 0;
  const parts = [
    achievements > 0 &&
      `${formatNumber(achievements)} ${achievements === 1 ? "achievement" : "achievements"}`,
    gamerscore > 0 && `${formatNumber(gamerscore)} gamerscore`,
  ].filter(Boolean);
  return parts.length ? `${parts.join(" and ")} to go` : "";
}

/** The rarest achievement still locked in a game, if its list is loaded. */
function rarestLeft(list: readonly Achievement[] | undefined): Achievement | undefined {
  let rarest: Achievement | undefined;
  for (const a of list ?? []) {
    if (a.isUnlocked || a.unlockedByPercent === undefined) continue;
    if (!rarest || a.unlockedByPercent < (rarest.unlockedByPercent ?? 100)) rarest = a;
  }
  return rarest;
}

/** One line on what a goal is and how far it's got, for the up next and finished lists. */
function GoalLine({
  progress,
  list,
  showSecrets,
}: {
  progress: GoalProgress;
  list?: readonly Achievement[] | undefined;
  showSecrets: boolean;
}) {
  if (progress.kind === "game") {
    const { title } = progress;
    if (!title) {
      // Not played yet: what's in it, once Xbox has listed it.
      if (!list?.length) return <span class="muted">Not played yet</span>;
      const counts = countsOf(unplayedTitle(progress.goal), list);
      return (
        <span class="hunt-row-progress is-figures">
          <Meter percent={0} label={`${progress.goal.name}: progress`} />
          <span class="muted">0 / {formatNumber(counts.count ?? 0)} achievements</span>
          <Gamerscore value={0} total={counts.total} className="gs muted" />
        </span>
      );
    }
    if (progress.done) return <span class="muted">Every achievement unlocked</span>;
    const counts = countsOf(title, list);
    // Like the trail: by gamerscore, so the bar agrees with the figures beside it.
    const percent = counts.total ? (100 * counts.earned) / counts.total : title.progressPercentage;
    return (
      <span class="hunt-row-progress is-figures">
        <Meter percent={percent} label={`${progress.goal.name}: progress`} />
        {counts.count !== undefined && counts.unlocked !== undefined && (
          <span class="muted">
            {formatNumber(counts.unlocked)} / {formatNumber(counts.count)} achievements
          </span>
        )}
        <Gamerscore value={counts.earned} total={counts.total} className="gs muted" />
      </span>
    );
  }
  const a = progress.achievement;
  return (
    <span class="muted">
      {progress.goal.titleName}
      {progress.done && a.unlockedAt ? ` · Unlocked ${formatDate(a.unlockedAt)}` : ""}
      {!progress.done && !isHiddenSecret(progress, showSecrets) && a.unlockedByPercent !== undefined
        ? ` · ${formatPercent(a.unlockedByPercent)} of gamers`
        : ""}
    </span>
  );
}

// --- Checkpoints ------------------------------------------------------------------------

/**
 * A game's trail: its progress bar, with flags at 25, 50 and 75% of its gamerscore, and a
 * line on how far off the next one is.
 */
function Trail({ counts }: { counts: Counts }) {
  const percent = counts.total ? (100 * counts.earned) / counts.total : 0;
  const { passed, next } = checkpointsOf(counts.earned, counts.total);
  return (
    <div class="trail">
      <div class="trail-track">
        <Meter percent={percent} label="Progress" />
        {CHECKPOINTS.map((at, i) => (
          <span
            key={at}
            class={`trail-flag${i < passed ? " is-passed" : ""}`}
            style={{ left: `${at}%` }}
            aria-hidden="true"
          >
            <span class="trail-flag-label">{at}%</span>
          </span>
        ))}
      </div>
      {counts.total > 0 && (
        <p class="trail-note">
          {next ? (
            <>
              {/* The flags say how many are passed, to those who can see them. */}
              <span class="visually-hidden">
                {passed} of {CHECKPOINTS.length} checkpoints passed.{" "}
              </span>
              <strong>
                {formatNumber(next.gamerscore)}
                <span aria-hidden="true">G</span>
                <span class="visually-hidden"> gamerscore</span>
              </strong>{" "}
              away from the next checkpoint.
            </>
          ) : (
            `All ${CHECKPOINTS.length} checkpoints passed. On to the finish!`
          )}
        </p>
      )}
    </div>
  );
}

// --- The stop you're on ------------------------------------------------------------------

function HereStop({
  progress,
  list,
  hunt,
  showSecrets,
  backdrop,
}: {
  progress: GoalProgress;
  list: readonly Achievement[] | undefined;
  hunt: HuntControls;
  showSecrets: boolean;
  backdrop: Backdrop | undefined;
}) {
  const name = shownName(progress, showSecrets);
  const href = hrefOf(progress);
  return (
    <li class="stop is-here" aria-current="step">
      <StopMarker kind="here" />
      <h2 class="stop-label">You are here</h2>
      <div class={`hunt-now-card${progress.kind === "achievement" ? " is-achievement" : ""}`}>
        <TileBackdrop backdrop={backdrop} width={SCREENSHOT_WIDTH} />
        <div class="hunt-now-art">
          <GoalPicture progress={progress} width={TILE_ART_WIDTH} />
        </div>
        <div class="hunt-now-body">
          <h3>
            <a href={href}>{name}</a>
          </h3>
          {progress.kind === "game" ? (
            <NowGame progress={progress} list={list} showSecrets={showSecrets} />
          ) : (
            <NowAchievement progress={progress} showSecrets={showSecrets} />
          )}
        </div>
        <details class="menu" data-menu>
          <summary class="menu-button" aria-label={`More options for ${name}`} title="More options">
            <Icon name="more" />
          </summary>
          <div class="menu-items">
            <HuntButton hunting onToggle={() => hunt.remove(progress.key)} />
          </div>
        </details>
      </div>
    </li>
  );
}

function NowGame({
  progress,
  list,
  showSecrets,
}: {
  progress: Extract<GoalProgress, { kind: "game" }>;
  list: readonly Achievement[] | undefined;
  showSecrets: boolean;
}) {
  const { title, goal } = progress;
  const rarest = rarestLeft(list);
  // A game you've not played: its list, if Xbox gives one, says what's in it.
  const counts = title
    ? countsOf(title, list)
    : list?.length
      ? countsOf(unplayedTitle(goal), list)
      : undefined;
  // Until Xbox lists what's in a game you've not played, there's nothing to count.
  if (!counts) return title ? null : <p class="muted">Not played yet</p>;
  return (
    <>
      <Trail counts={counts} />
      <GameFigures counts={counts} />
      {rarest?.unlockedByPercent !== undefined && (
        <p class="muted hunt-rarest">
          The rarest one left
          {rarest.isSecret && !showSecrets ? (
            ", a secret achievement,"
          ) : (
            <>
              , <strong>{rarest.name}</strong>,
            </>
          )}{" "}
          was unlocked by only {formatPercent(rarest.unlockedByPercent)} of gamers.
        </p>
      )}
    </>
  );
}

function NowAchievement({
  progress,
  showSecrets,
}: {
  progress: Extract<GoalProgress, { kind: "achievement" }>;
  showSecrets: boolean;
}) {
  const a = progress.achievement;
  const hidden = isHiddenSecret(progress, showSecrets);
  return (
    <>
      <p class="muted">{progress.goal.titleName}</p>
      <p>{hidden ? "Hidden to avoid spoilers." : a.description}</p>
      <p class="hunt-achievement-facts">
        <Gamerscore value={a.gamerscore} className="gs gs-strong" />
        <RarityBadge rarity={rarity(a)} />
        {a.unlockedByPercent !== undefined && (
          <span class="muted">{formatPercent(a.unlockedByPercent)} of gamers unlocked this</span>
        )}
      </p>
    </>
  );
}

// --- The path ----------------------------------------------------------------------------

/** The dot on the path beside a stop: a stamp behind you, a pin where you are, a number ahead. */
function StopMarker({ kind, number }: { kind: "behind" | "here" | "ahead"; number?: number }) {
  return (
    <span class={`stop-marker is-${kind}`} aria-hidden="true">
      {kind === "behind" ? (
        <Icon name="check" />
      ) : kind === "here" ? (
        <Icon name="target" />
      ) : (
        number
      )}
    </span>
  );
}

const BEHIND_SHOWN = 3; // finished goals shown before you ask for the rest

/**
 * Your hunt as a journey: the goals you've finished behind you, stamped, then the one you're
 * on, then the rest ahead, in your order. Underneath, it's one ordered list, so screen readers
 * and keyboards go along it in order; the one you're on is marked as the current step.
 */
function Journey({
  progress,
  lists,
  goals,
  hunt,
  showSecrets,
  onAdd,
  library,
}: {
  progress: readonly GoalProgress[];
  lists: ReadonlyMap<string, readonly Achievement[]>;
  goals: readonly Goal[];
  hunt: HuntControls;
  showSecrets: boolean;
  onAdd: () => void;
  library: Library;
}) {
  const active = progress.filter((p) => !p.done);
  const finished = progress.filter((p) => p.done);
  const [current, ...upNext] = active;
  const [allBehind, setAllBehind] = useState(false);
  const behind = allBehind ? finished : finished.slice(-BEHIND_SHOWN);
  const earlier = finished.length - Math.min(finished.length, BEHIND_SHOWN);
  // The one you're on first: its backdrop is the biggest.
  const backdrops = useBackdrops(library, [...active, ...behind]);
  const backdropOf = (p: GoalProgress) => {
    const id = gameOf(p)?.titleId;
    return id === undefined ? undefined : backdrops.get(id);
  };

  const [said, say] = useState("");
  const refocus = useRef<string | undefined>(undefined);
  const reveal = useRef<string | undefined>(undefined);
  // Places here are 1 on in the active list: the one you're on is place 0.
  const move = (from: number, to: number) => {
    const goal = upNext[from];
    if (!goal || to < -1 || to >= upNext.length || to === from) return;
    const place = placeAmong(
      goals,
      active.map((p) => p.key),
      to + 1,
    );
    if (place === undefined) return;
    void hunt.move(goal.key, place);
    const name = shownName(goal, showSecrets);
    say(
      to === -1
        ? `Now hunting ${name}.`
        : `${name} moved to stop ${to + 1} of ${upNext.length} ahead.`,
    );
  };
  const reorder = useDragReorder(upNext.length, move, "y");
  // After a move: the control to focus again (moving a row can lose it), and the row to keep
  // in view. Only once the list is in its new order: Safari drops focus from a row as it
  // moves, so focusing it any sooner (on an earlier render) would be undone.
  const order = upNext.map((p) => p.key).join(" ");
  useEffect(() => {
    if (reveal.current) {
      document
        .querySelector(`[data-goal="${CSS.escape(reveal.current)}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: scrolling() });
      reveal.current = undefined;
    }
    if (refocus.current) {
      document
        .querySelector<HTMLElement>(`[data-control="${CSS.escape(refocus.current)}"]`)
        ?.focus();
      refocus.current = undefined;
    }
  }, [order]);

  return (
    <section class="journey-section" aria-label="Your hunt" aria-busy={hunt.saving || undefined}>
      {earlier > 0 && (
        <button
          type="button"
          class="button-quiet journey-earlier"
          aria-expanded={allBehind}
          onClick={() => setAllBehind(!allBehind)}
        >
          <span>
            <Icon name={allBehind ? "chevron-down" : "chevron-up"} />
            {allBehind
              ? "Hide earlier finished goals"
              : `Show ${earlier} earlier finished ${earlier === 1 ? "goal" : "goals"}`}
          </span>
        </button>
      )}
      <ol class="journey">
        {behind.map((p) => (
          <BehindStop
            key={p.key}
            progress={p}
            hunt={hunt}
            showSecrets={showSecrets}
            backdrop={backdropOf(p)}
          />
        ))}
        {current ? (
          <HereStop
            progress={current}
            list={lists.get(current.goal.titleId)}
            hunt={hunt}
            showSecrets={showSecrets}
            backdrop={backdropOf(current)}
          />
        ) : (
          <li class="stop is-here is-all-done" aria-current="step">
            <StopMarker kind="here" />
            <h2 class="stop-label">You are here</h2>
            <p class="hunt-all-done">
              <Completed /> You've finished everything on your hunt. What's next?
            </p>
          </li>
        )}
        {upNext.map((p, i) => {
          const name = shownName(p, showSecrets);
          const { transform, dragging, shifting } = reorder.shift(i);
          return (
            <li
              class={`stop is-ahead hunt-row${dragging ? " is-dragging" : ""}${shifting ? " is-shifting" : ""}`}
              key={p.key}
              data-goal={p.key}
              style={transform ? { transform } : undefined}
            >
              <TileBackdrop backdrop={backdropOf(p)} width={ROW_BACKDROP_WIDTH} />
              <StopMarker kind="ahead" number={i + 2} />
              <GoalPicture progress={p} width={TILE_ART_WIDTH} />
              <div class="hunt-row-text">
                {i === 0 && <span class="stop-next">Next stop</span>}
                <a class="hunt-row-name" href={hrefOf(p)}>
                  {name}
                </a>
                <GoalLine progress={p} list={lists.get(p.goal.titleId)} showSecrets={showSecrets} />
              </div>
              <details class="menu" data-menu>
                <summary
                  class="menu-button"
                  aria-label={`More options for ${name}`}
                  title="More options"
                >
                  <Icon name="more" />
                </summary>
                <div class="menu-items">
                  <button
                    type="button"
                    class="menu-item"
                    onClick={(event) => {
                      const menu = event.currentTarget.closest<HTMLDetailsElement>("[data-menu]");
                      if (menu) menu.open = false;
                      move(i, -1);
                    }}
                  >
                    <span>
                      <Icon name="target" />
                      Hunt this now
                    </span>
                  </button>
                  {upNext.length > 1 && (
                    <MenuRow label="Move">
                      <MenuIconAction
                        icon="chevron-up"
                        label="Move up"
                        disabled={i === 0}
                        onClick={() => {
                          reveal.current = p.key;
                          move(i, i - 1);
                        }}
                      />
                      <MenuIconAction
                        icon="chevron-down"
                        label="Move down"
                        disabled={i === upNext.length - 1}
                        onClick={() => {
                          reveal.current = p.key;
                          move(i, i + 1);
                        }}
                      />
                    </MenuRow>
                  )}
                  <HuntButton hunting onToggle={() => hunt.remove(p.key)} />
                </div>
              </details>
              {upNext.length > 1 && (
                <button
                  type="button"
                  class="drag-handle hunt-handle"
                  data-control={`${p.key}/handle`}
                  aria-label={`Reorder ${name}`}
                  aria-describedby="hunt-reorder-hint"
                  title="Drag to reorder"
                  onPointerDown={(event) => reorder.start(i, event)}
                  onKeyDown={(event) => {
                    const to = { ArrowUp: i - 1, ArrowDown: i + 1 }[event.key];
                    if (to === undefined || to < 0 || to >= upNext.length) return;
                    event.preventDefault();
                    refocus.current = `${p.key}/handle`;
                    move(i, to);
                  }}
                >
                  <Icon name="grip" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div class="journey-end">
        <span class="stop-marker is-end" aria-hidden="true">
          <Icon name="trophy" />
        </span>
        <button type="button" class="button-quiet hunt-add" onClick={onAdd}>
          <span>
            <Icon name="plus" />
            Add another goal
          </span>
        </button>
      </div>
      <p id="hunt-reorder-hint" class="visually-hidden">
        Drag, or press the up and down arrow keys, to change the order.
      </p>
      <p class="visually-hidden" aria-live="polite">
        {said}
      </p>
    </section>
  );
}

/** A goal you've finished: stamped on the path behind you. */
function BehindStop({
  progress,
  hunt,
  showSecrets,
  backdrop,
}: {
  progress: GoalProgress;
  hunt: HuntControls;
  showSecrets: boolean;
  backdrop: Backdrop | undefined;
}) {
  const name = shownName(progress, showSecrets);
  return (
    <li class="stop is-behind hunt-row is-finished">
      <TileBackdrop backdrop={backdrop} width={ROW_BACKDROP_WIDTH} />
      <StopMarker kind="behind" />
      <GoalPicture progress={progress} width={TILE_ART_WIDTH} />
      <div class="hunt-row-text">
        <span class="visually-hidden">Finished: </span>
        <a class="hunt-row-name" href={hrefOf(progress)}>
          {name}
        </a>
        <GoalLine progress={progress} showSecrets={showSecrets} />
      </div>
      <details class="menu" data-menu>
        <summary class="menu-button" aria-label={`More options for ${name}`} title="More options">
          <Icon name="more" />
        </summary>
        <div class="menu-items">
          <HuntButton hunting onToggle={() => hunt.remove(progress.key)} />
        </div>
      </details>
    </li>
  );
}

// --- Since you were last here, and the journal ----------------------------------------------

const plural = (n: number, one: string, many: string) =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

const listed = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? "");

/**
 * One goal's moments, told together: "Unlocked 2 achievements in Halo Infinite, worth 100
 * gamerscore, and finished it", or "Passed the 25% and 50% checkpoints in Speedway".
 */
function LineText({ line }: { line: Line }) {
  const name = <strong>{line.name}</strong>;
  // Finishing says it all: no need for the checkpoints on the way.
  const percents = line.finished ? [] : line.percents;
  const checkpoints = (
    <>
      the <strong>{listed(percents.map((p) => `${p}%`))}</strong>{" "}
      {percents.length === 1 ? "checkpoint" : "checkpoints"}
    </>
  );
  if (!line.unlocked && !percents.length) return <>Finished {name}</>;
  return (
    <>
      {line.unlocked ? (
        <>
          Unlocked <strong>{plural(line.unlocked.count, "achievement", "achievements")}</strong> in{" "}
          {name}
          {line.unlocked.gamerscore > 0 &&
            `, worth ${plural(line.unlocked.gamerscore, "gamerscore", "gamerscore")}`}
          {percents.length > 0 && <>, passing {checkpoints}</>}
        </>
      ) : (
        <>
          Passed {checkpoints} in {name}
        </>
      )}
      {line.finished && ", and finished it"}
    </>
  );
}

const iconOf = (line: Line) =>
  line.finished ? "check" : line.percents.length ? "target" : "trophy";

/**
 * "Unlocked 3 achievements, finished 1 goal and passed 2 checkpoints", for screen readers to
 * hear as it appears.
 */
export function newsSummary(news: readonly JournalEntry[]): string {
  const count = (kind: JournalEntry["kind"]) => news.filter((e) => e.kind === kind).length;
  const unlocked = news.reduce((sum, e) => sum + (e.kind === "day" ? e.count : 0), 0);
  const finished = count("finished");
  const passed = count("checkpoint");
  const parts = [
    unlocked > 0 && `unlocked ${plural(unlocked, "achievement", "achievements")}`,
    finished > 0 && `finished ${plural(finished, "goal", "goals")}`,
    passed > 0 && `passed ${plural(passed, "checkpoint", "checkpoints")}`,
  ].filter((part): part is string => !!part);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return said ? `Since you were last here, you ${said}.` : "";
}

/** What's moved on since you were last here: a moment to enjoy before getting on. */
function News({ news, onDismiss }: { news: readonly JournalEntry[]; onDismiss: () => void }) {
  return (
    <section class="hunt-news" aria-labelledby="hunt-news-heading">
      <div class="hunt-news-head">
        <h2 id="hunt-news-heading">
          <Icon name="star" className="heading-icon" />
          Since you were last here
        </h2>
        <button type="button" class="button-quiet" onClick={onDismiss}>
          Got it
        </button>
      </div>
      <ul class="hunt-news-list">
        {linesOf(news).map((line) => (
          <li key={line.key}>
            <Icon name={iconOf(line)} />
            <span>
              <LineText line={line} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Wide enough for the summaries to sit beside the hunt (matches the stylesheet). */
const SIDE_BY_SIDE = "(min-width: 1000px)";
const JOURNAL_SHOWN = 5; // the newest days, before you ask for the rest

/** "2026-12-08", shown as this device shows dates (midday: the same day wherever you are). */
const formatDay = (day: string) => formatDate(new Date(`${day}T12:00:00`).toISOString());

/** The moments along the way, a day at a time, newest first. */
function JournalList({ entries }: { entries: readonly JournalEntry[] }) {
  const [all, setAll] = useState(false);
  // Beside the hunt there's room to show it; above it, on a phone, it's folded away.
  const beside = useMediaQuery(SIDE_BY_SIDE);
  const [opened, setOpened] = useState(false);
  const open = beside || opened;
  const days = journalDays(entries);
  const shown = all ? days : days.slice(0, JOURNAL_SHOWN);
  return (
    <section class="hunt-journal" aria-labelledby="hunt-journal-heading">
      <div class="hunt-journal-head">
        <h2 id="hunt-journal-heading">Journal</h2>
        {!beside && (
          <button
            type="button"
            class="button-quiet"
            aria-expanded={opened}
            aria-controls="hunt-journal-body"
            onClick={() => setOpened(!opened)}
          >
            {opened ? "Hide" : `Show (${days.length})`}
            <span class="visually-hidden"> the journal</span>
          </button>
        )}
      </div>
      <div id="hunt-journal-body" hidden={!open}>
        {entries.length === 0 ? (
          <p class="muted">
            Each day you unlock achievements in a game you're hunting is written here, along with
            the goals you finish and the checkpoints you pass.
          </p>
        ) : (
          <ol class="journal-list">
            {shown.map(({ day, lines }) => (
              <li key={day}>
                <h3 class="muted">
                  <time dateTime={day}>{formatDay(day)}</time>
                </h3>
                <ul class="journal-lines">
                  {lines.map((line) => (
                    <li key={line.key}>
                      <LineText line={line} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
        {days.length > JOURNAL_SHOWN && (
          <button
            type="button"
            class="button-quiet journal-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show less" : `Show the whole journal (${plural(days.length, "day", "days")})`}
          </button>
        )}
      </div>
    </section>
  );
}

// --- Adding to the hunt -------------------------------------------------------------------

const STORE_SEARCH_DELAY_MS = 400; // wait for a pause in typing before asking the Store
const STORE_SEARCH_MIN = 2; // characters

type StoreSearch =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "failed" }
  | { kind: "ready"; games: StoreGame[] };

/** Searches the Xbox store as you type, once you pause. */
function useStoreSearch(query: string, open: boolean): StoreSearch {
  const [found, setFound] = useState<StoreSearch>({ kind: "idle" });
  useEffect(() => {
    if (!open || query.length < STORE_SEARCH_MIN) {
      setFound({ kind: "idle" });
      return;
    }
    setFound({ kind: "searching" });
    const stop = new AbortController();
    const timer = setTimeout(() => {
      searchStore(query, undefined, stop.signal).then(
        (games) => setFound({ kind: "ready", games }),
        () => !stop.signal.aborted && setFound({ kind: "failed" }),
      );
    }, STORE_SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [query, open]);
  return found;
}

/** An "Add" button for the picker: screen readers hear what it adds. */
function AddButton({ name, onAdd }: { name: string; onAdd: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      class="button-quiet picker-add"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onAdd();
        } finally {
          setBusy(false);
        }
      }}
    >
      <span>
        <Icon name="plus" />
        Add<span class="visually-hidden"> {name} to your hunt</span>
      </span>
    </button>
  );
}

function Added() {
  return (
    <span class="muted picker-added">
      <Icon name="check" />
      Added
    </span>
  );
}

/**
 * A game from the Store. Adding it looks up its Xbox title ID first: if you've played it, it's
 * your own game that's added; if it has no achievements, there's nothing to hunt.
 */
function StoreRow({
  game,
  titles,
  hunt,
}: {
  game: StoreGame;
  titles: readonly Title[];
  hunt: HuntControls;
}) {
  const [titleId, setTitleId] = useState<string>();
  const [note, setNote] = useState("");
  const add = async () => {
    setNote("");
    let found: Awaited<ReturnType<typeof storeTitle>>;
    try {
      found = await storeTitle(game.productId);
    } catch {
      setNote("Couldn't reach the Xbox store. Try again in a moment.");
      return;
    }
    if (!found.titleId || !found.hasAchievements) {
      setNote("This one has no Xbox achievements to hunt.");
      return;
    }
    const yours = titles.find((t) => t.titleId === found.titleId);
    if (yours && isCompleted(yours)) {
      setNote("You've already unlocked everything in this one.");
      return;
    }
    setTitleId(found.titleId);
    await hunt.add(
      yours
        ? gameGoal(yours, Date.now())
        : storeGameGoal(found.titleId, game, Date.now(), found.is360),
    );
  };
  return (
    <li class="picker-row">
      <AchievementIcon url={art(game.imageUrl, TILE_ART_WIDTH)} fallback="gamepad" />
      <span class="picker-row-text">
        <strong>{game.name}</strong>
        <span class="muted" aria-live="polite">
          {note || "On the Xbox store"}
        </span>
      </span>
      {titleId && hunt.has(gameGoalKey(titleId)) ? (
        <Added />
      ) : (
        <AddButton name={game.name} onAdd={add} />
      )}
    </li>
  );
}

/** A game's achievements you've still to unlock, to add one at a time. */
function AchievementChoices({
  game,
  library,
  hunt,
  showSecrets,
}: {
  game: Title;
  library: Library;
  hunt: HuntControls;
  showSecrets: boolean;
}) {
  const [list, setList] = useState<Loaded<Achievement[]>>({ kind: "loading" });
  const [search, setSearch] = useState("");
  useEffect(() => {
    let current = true;
    setList({ kind: "loading" });
    library.achievements(game).then(
      (value) => current && setList({ kind: "ready", value }),
      () => current && setList({ kind: "failed", message: "" }),
    );
    return () => {
      current = false;
    };
  }, [game, library]);
  if (list.kind === "loading") return <p class="muted">Loading achievements…</p>;
  if (list.kind === "failed") {
    return <p class="muted">Couldn't load this game's achievements. Try again in a moment.</p>;
  }
  const query = search.trim().toLocaleLowerCase("en-GB");
  const hidden = (a: Achievement) => a.isSecret && !showSecrets;
  const locked = list.value
    .filter((a) => !a.isUnlocked)
    .filter(
      (a) =>
        !query ||
        (!hidden(a) && `${a.name} ${a.description}`.toLocaleLowerCase("en-GB").includes(query)),
    );
  return (
    <>
      <input
        type="search"
        class="picker-search"
        placeholder="Search its achievements"
        aria-label={`Search achievements in ${game.name}`}
        value={search}
        onInput={(event) => setSearch(event.currentTarget.value)}
      />
      <ul class="picker-list">
        {locked.map((a) => {
          const name = hidden(a) ? "Secret achievement" : a.name;
          return (
            <li class="picker-row picker-achievement" key={a.id}>
              <AchievementIcon url={a.iconUrl} />
              <span class="picker-row-text">
                <strong>{name}</strong>
                <span class="muted">{hidden(a) ? "Hidden to avoid spoilers" : a.description}</span>
                <span class="picker-facts">
                  <Gamerscore value={a.gamerscore} className="gs muted" />
                  {a.unlockedByPercent !== undefined && (
                    <span class="muted">{formatPercent(a.unlockedByPercent)} of gamers</span>
                  )}
                </span>
              </span>
              {hunt.has(achievementGoalKey(game.titleId, a.id)) ? (
                <Added />
              ) : (
                <AddButton
                  name={name}
                  onAdd={() => hunt.add(achievementGoal(game, a, Date.now()))}
                />
              )}
            </li>
          );
        })}
      </ul>
      <p class="muted" aria-live="polite">
        {locked.length === 0
          ? query
            ? "No achievements match."
            : "You've unlocked every achievement in this one."
          : ""}
      </p>
    </>
  );
}

/**
 * Adding to the hunt: search your games (add one, or choose from its achievements), and the
 * Xbox store for games you haven't played.
 */
function AddToHunt({
  open,
  onClose,
  titles,
  library,
  hunt,
  showSecrets,
}: {
  open: boolean;
  onClose: () => void;
  titles: readonly Title[];
  library: Library;
  hunt: HuntControls;
  showSecrets: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const gameHeading = useRef<HTMLHeadingElement>(null);
  const [search, setSearch] = useState("");
  const [game, setGame] = useState<Title>();
  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (open && !box.open) {
      setSearch("");
      setGame(undefined);
      box.showModal();
    } else if (!open && box.open) box.close();
  }, [open]);
  // Moving between the list and a game's achievements: focus follows, so it isn't lost.
  const choose = (next: Title | undefined) => {
    setGame(next);
    requestAnimationFrame(() => (next ? gameHeading : searchBox).current?.focus());
  };

  const query = search.trim();
  const lower = query.toLocaleLowerCase("en-GB");
  const games = titles.filter(
    (t) =>
      !isCompleted(t) && t.totalGamerscore > 0 && t.name.toLocaleLowerCase("en-GB").includes(lower),
  );
  const store = useStoreSearch(query, open && !game);
  // Games you've played are listed as yours, so the Store's copies are left out.
  const yours = new Set(titles.map((t) => sameName(t.name)));
  const fromStore =
    store.kind === "ready"
      ? store.games.filter((g) => isProductId(g.productId) && !yours.has(sameName(g.name)))
      : [];

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (the browser does that)
    <dialog
      class="picker"
      ref={dialog}
      aria-labelledby="hunt-picker-title"
      onClose={onClose}
      // Clicking the backdrop (outside the box) closes it too. Closing it at once, rather than
      // on the next render, means the page behind is usable straight away.
      onClick={(event) => event.target === dialog.current && dialog.current?.close()}
    >
      <div class="picker-head">
        <h2 id="hunt-picker-title">Add to your hunt</h2>
        <button
          type="button"
          class="button-quiet picker-close"
          aria-label="Close"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="cross" />
        </button>
      </div>
      <div class="picker-body">
        {game ? (
          <>
            <button
              type="button"
              class="button-quiet picker-back"
              onClick={() => choose(undefined)}
            >
              <Icon name="arrow-left" />
              All games
            </button>
            <div class="picker-game-head">
              <h3 class="picker-game" ref={gameHeading} tabIndex={-1}>
                {game.name}
              </h3>
              {hunt.has(gameGoalKey(game.titleId)) ? (
                <Added />
              ) : (
                <button
                  type="button"
                  class="button-quiet picker-add"
                  onClick={() => hunt.add(gameGoal(game, Date.now()))}
                >
                  <span>
                    <Icon name="plus" />
                    Add the whole game
                  </span>
                </button>
              )}
            </div>
            <AchievementChoices
              game={game}
              library={library}
              hunt={hunt}
              showSecrets={showSecrets}
            />
          </>
        ) : (
          <>
            <input
              ref={searchBox}
              type="search"
              class="picker-search"
              placeholder="Search for a game"
              aria-label="Search for a game"
              value={search}
              onInput={(event) => setSearch(event.currentTarget.value)}
            />
            <h3 class="picker-section">Your games</h3>
            <ul class="picker-list">
              {games.map((t) => (
                <li class="picker-row" key={t.titleId}>
                  <AchievementIcon url={art(t.imageUrl, TILE_ART_WIDTH)} fallback="gamepad" />
                  <span class="picker-row-text">
                    <strong>{t.name}</strong>
                    <span class="muted">
                      {Math.floor(t.progressPercentage)}% ·{" "}
                      {leftIn({ ...countsOf(t, undefined), count: undefined })}
                    </span>
                  </span>
                  {hunt.has(gameGoalKey(t.titleId)) ? (
                    <Added />
                  ) : (
                    <AddButton name={t.name} onAdd={() => hunt.add(gameGoal(t, Date.now()))} />
                  )}
                  <button
                    type="button"
                    class="button-quiet picker-more"
                    aria-label={`Choose achievements in ${t.name}`}
                    title="Choose achievements"
                    onClick={() => choose(t)}
                  >
                    <Icon name="chevron-right" />
                  </button>
                </li>
              ))}
            </ul>
            {games.length === 0 && (
              <p class="muted">{query ? "None of your games match." : "Nothing left to hunt."}</p>
            )}
            <h3 class="picker-section">More games</h3>
            {fromStore.length > 0 && (
              <ul class="picker-list">
                {fromStore.map((g) => (
                  <StoreRow key={g.productId} game={g} titles={titles} hunt={hunt} />
                ))}
              </ul>
            )}
            <p class="muted" aria-live="polite">
              {query.length < STORE_SEARCH_MIN
                ? "Type a name to find games you haven't played yet on the Xbox store."
                : store.kind === "searching"
                  ? "Searching the Xbox store…"
                  : store.kind === "failed"
                    ? "Couldn't search the Xbox store. Check your connection and try again."
                    : fromStore.length === 0
                      ? "No other games with achievements match on the Xbox store."
                      : ""}
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}

// --- The page ----------------------------------------------------------------------------

/**
 * Games' latest achievement lists, for the goals that need them: achievement goals (to see
 * whether they're unlocked) and the game you're hunting now (for its rarest one left).
 * Loaded again when your games change, which is cheap: unchanged games are kept.
 */
interface Lists {
  lists: ReadonlyMap<string, readonly Achievement[]>; // by goal title ID
  /** Every game wanted has been asked for; `failed` lists those that couldn't be loaded. */
  settled: boolean;
  failed: ReadonlySet<string>;
}

function useAchievementLists(
  library: Library,
  wanted: ReadonlyMap<string, Title>, // by goal title ID
): Lists {
  const [lists, setLists] = useState<ReadonlyMap<string, readonly Achievement[]>>(new Map());
  const [done, setDone] = useState<{ key: string; failed: ReadonlySet<string> }>();
  // Each game's progress is in the key, so a new unlock loads its list again.
  const wantedKey = [...wanted]
    .map(([id, t]) => `${id}:${t.titleId}:${t.currentGamerscore}`)
    .join(",");
  useEffect(() => {
    let current = true;
    (async () => {
      const failed = new Set<string>();
      for (const [id, title] of wanted) {
        try {
          const list = await library.achievements(title);
          if (!current) return;
          setLists((before) => new Map(before).set(id, list));
        } catch {
          // Offline, say, or a game Xbox won't list before it's played: the copy kept with
          // the goal will do for now.
          failed.add(id);
        }
      }
      if (current) setDone({ key: wantedKey, failed });
    })();
    return () => {
      current = false;
    };
  }, [library, wantedKey]);
  return {
    lists,
    settled: done?.key === wantedKey,
    failed: done?.failed ?? new Set(),
  };
}

/** Where each goal has got to, to compare with next time. */
function statesOf(
  progress: readonly GoalProgress[],
  lists: ReadonlyMap<string, readonly Achievement[]>,
): Seen {
  const seen: Seen = {};
  for (const p of progress) {
    if (p.kind === "achievement") {
      seen[p.key] = { name: p.achievement.name, done: p.done };
      continue;
    }
    const list = lists.get(p.goal.titleId);
    const counts = p.title
      ? countsOf(p.title, list)
      : list?.length
        ? countsOf(unplayedTitle(p.goal), list)
        : undefined;
    seen[p.key] = {
      name: p.goal.name,
      done: p.done,
      ...(counts && counts.total > 0 ? { earned: counts.earned, total: counts.total } : {}),
    };
  }
  return seen;
}

/**
 * Notes where your goals have got to, once everything's loaded, and gives back what's moved
 * on since you were last here (gathered up while you're on the page) and the journal.
 */
function useJournal(
  library: Library,
  progress: readonly GoalProgress[],
  lists: Lists,
  ready: boolean,
): { news: JournalEntry[]; journal: JournalEntry[] | undefined; clearNews: () => void } {
  const [news, setNews] = useState<JournalEntry[]>([]);
  const [journal, setJournal] = useState<JournalEntry[]>();
  const looking = useRef(Promise.resolve());
  useEffect(() => {
    library.journal().then(
      (j) => j.entries().then(setJournal),
      () => {},
    );
  }, [library]);
  // Achievements are only known to be unlocked once their game's list loads: until every one
  // that's needed has, a look could wrongly note them as locked.
  const sure =
    ready &&
    lists.settled &&
    progress.every((p) => p.kind !== "achievement" || !lists.failed.has(p.goal.titleId));
  const states = statesOf(progress, lists.lists);
  // Only whole games: finishing a single achievement you're hunting is said already.
  const days = daysOf(
    progress.flatMap((p) => {
      const achievements = lists.lists.get(p.goal.titleId);
      return p.kind === "game" && achievements
        ? [{ key: p.key, name: p.goal.name, addedAt: p.goal.addedAt, achievements }]
        : [];
    }),
  );
  const statesKey = JSON.stringify([states, days]);
  useEffect(() => {
    if (!sure) return;
    const unlockedAt = new Map(
      progress.flatMap((p) =>
        p.kind === "achievement" && p.achievement.unlockedAt
          ? [[p.key, p.achievement.unlockedAt] as const]
          : [],
      ),
    );
    const games = new Map(
      progress.flatMap((p) => {
        const list = lists.lists.get(p.goal.titleId);
        return p.kind === "game" && list ? [[p.key, list] as const] : [];
      }),
    );
    // Dated by the unlock that did it, where that's known.
    const reached = (key: string, percent?: number) => {
      const list = games.get(key);
      return list ? reachedAt(list, percent) : unlockedAt.get(key);
    };
    looking.current = looking.current.then(async () => {
      try {
        const journal = await library.journal();
        const { changes, entries } = await journal.look(
          states,
          new Date().toISOString(),
          reached,
          days,
        );
        setJournal(entries);
        // A day you've unlocked more on since takes the place of what was said about it.
        const ids = new Set(changes.map(entryId));
        if (changes.length)
          setNews((before) => [...before.filter((e) => !ids.has(entryId(e))), ...changes]);
      } catch {
        // Couldn't save: it'll be looked at again next time.
      }
    });
  }, [library, sure, statesKey]);
  return { news, journal, clearNews: () => setNews([]) };
}

export function HuntPage({
  overview,
  library,
  hunt,
  showSecrets = false,
}: {
  overview: Overview;
  library: Library;
  hunt: HuntControls;
  showSecrets?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const goals = hunt.goals ?? [];
  const titles = overview.titles;
  const find = titleFinder(titles);
  // The game you're hunting now is the first unfinished game goal, unless an achievement
  // goal comes first: its list only matters if it's current, but finding out needs it.
  const firstGame = goals.find((g): g is GameGoal => {
    const title = find(g);
    return g.kind === "game" && !(title && isCompleted(title));
  });
  // Lists are kept under each goal's own title ID, whichever version of the game they're for.
  // The one you're on comes first; games ahead follow, for their figures (kept, so quick).
  const wanted = new Map<string, Title>();
  const firstTitle = firstGame && find(firstGame);
  if (firstGame && firstTitle) wanted.set(firstGame.titleId, firstTitle);
  for (const g of goals) {
    const title = find(g);
    if (title && (g.kind === "achievement" || !isCompleted(title))) wanted.set(g.titleId, title);
    // Games you've not played yet aren't in your history: their lists say what's in them.
    if (!title && g.kind === "game") wanted.set(g.titleId, unplayedTitle(g));
  }
  // Finished games played while you were hunting them, last: the journal counts their days,
  // the last one especially. Their lists are kept on the device, so this is quick after once.
  for (const g of goals) {
    const title = find(g);
    if (g.kind === "game" && title && isCompleted(title) && !wanted.has(g.titleId))
      if (title.lastPlayed && Date.parse(title.lastPlayed) >= Date.parse(g.addedAt))
        wanted.set(g.titleId, title);
  }
  const loaded = useAchievementLists(library, wanted);
  const { lists } = loaded;
  const progress = progressOf(goals, titles, lists);
  const { news, journal, clearNews } = useJournal(library, progress, loaded, !!hunt.goals);
  const heading = useRef<HTMLHeadingElement>(null);
  const showJournal = !!journal && (goals.length > 0 || journal.length > 0);
  const showSide = news.length > 0 || showJournal;

  const addButton = (
    <button type="button" class="button-quiet hunt-add" onClick={() => setPicking(true)}>
      <span>
        <Icon name="plus" />
        Add<span class="visually-hidden"> to hunt</span>
      </span>
    </button>
  );
  return (
    <>
      {/* The menu already says where you are, so the page's title is for screen readers. */}
      <h1 class="visually-hidden" tabIndex={-1} ref={heading}>
        Hunt
      </h1>
      <div class={`hunt-layout${showSide ? " has-side" : ""}`}>
        {/* The summaries come first, so you needn't pass every goal to reach them. */}
        {showSide && (
          <aside class="hunt-side" aria-label="How you're doing">
            {news.length > 0 && (
              <News
                news={news}
                onDismiss={() => {
                  clearNews();
                  heading.current?.focus(); // the button's gone: start from the top
                }}
              />
            )}
            {showJournal && journal && <JournalList entries={journal} />}
          </aside>
        )}
        <p class="visually-hidden hunt-news-said" aria-live="polite">
          {newsSummary(news)}
        </p>
        <div class="hunt-main">
          {goals.length > 0 && <div class="hunt-head">{addButton}</div>}
          {!hunt.goals ? (
            <p class="muted">Loading your hunt…</p>
          ) : goals.length === 0 ? (
            <div class="hunt-empty">
              <Icon name="target" className="hunt-empty-icon" />
              <h2>Plan what to hunt next</h2>
              <p class="muted">
                Line up the games and achievements you're going for. Your progress comes straight
                from Xbox, so it moves on by itself as you unlock things.
              </p>
              <p class="muted">
                Add any game, even one you haven't played yet, or pick single achievements from your
                games.
              </p>
              {addButton}
            </div>
          ) : (
            <Journey
              progress={progress}
              lists={lists}
              goals={goals}
              hunt={hunt}
              showSecrets={showSecrets}
              onAdd={() => setPicking(true)}
              library={library}
            />
          )}
        </div>
      </div>
      <AddToHunt
        open={picking}
        onClose={() => setPicking(false)}
        titles={titles}
        library={library}
        hunt={hunt}
        showSecrets={showSecrets}
      />
    </>
  );
}
