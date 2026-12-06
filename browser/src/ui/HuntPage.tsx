/**
 * The hunt page: what you're going for next. The first goal still to finish is the one
 * you're hunting now; the rest are up next, in your order; finished ones collect below.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  type AchievementGoal,
  type Goal,
  type GoalProgress,
  gameGoal,
  gameGoalKey,
  placeAmong,
  progressOf,
} from "../hunt";
import type { Library, Overview } from "../session";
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
} from "./components";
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

/** "Add to hunt" or "Remove from hunt", as a button or a menu item. Closes its menu once done. */
export function HuntButton({
  hunting,
  onToggle,
  className = "menu-item",
  label,
}: {
  hunting: boolean;
  onToggle: () => Promise<void>;
  className?: string;
  label?: string; // what screen readers hear instead, e.g. "Add Halo Infinite to your hunt"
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
        {hunting ? "Remove from hunt" : "Add to hunt"}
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

/** Where a goal links to: its game, or the achievement on its game's page. */
const hrefOf = (p: GoalProgress) =>
  p.kind === "game"
    ? `/games/${p.goal.titleId}`
    : achievementHref(p.goal.titleId, p.achievement.id);

/** A locked secret you've not asked to see: its name and description stay hidden. */
const isHiddenSecret = (p: GoalProgress, showSecrets: boolean) =>
  p.kind === "achievement" && p.achievement.isSecret && !p.achievement.isUnlocked && !showSecrets;

function shownName(p: GoalProgress, showSecrets: boolean) {
  return isHiddenSecret(p, showSecrets) ? "Secret achievement" : nameOf(p);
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
function GoalLine({ progress, showSecrets }: { progress: GoalProgress; showSecrets: boolean }) {
  if (progress.kind === "game") {
    const { title } = progress;
    if (!title) return <span class="muted">Not started yet</span>;
    if (progress.done) return <span class="muted">Every achievement unlocked</span>;
    return (
      <span class="hunt-row-progress">
        <Meter percent={title.progressPercentage} label={`${progress.goal.name}: progress`} />
        <span class="muted">{Math.floor(title.progressPercentage)}%</span>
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

// --- Now hunting ----------------------------------------------------------------------

function NowHunting({
  progress,
  list,
  hunt,
  showSecrets,
}: {
  progress: GoalProgress;
  list: readonly Achievement[] | undefined;
  hunt: HuntControls;
  showSecrets: boolean;
}) {
  const name = shownName(progress, showSecrets);
  const href = hrefOf(progress);
  return (
    <section class="hunt-now" aria-labelledby="hunt-now-heading">
      <h2 id="hunt-now-heading" class="hunt-heading">
        <Icon name="target" className="heading-icon" />
        Now hunting
      </h2>
      <div class={`hunt-now-card${progress.kind === "achievement" ? " is-achievement" : ""}`}>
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
    </section>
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
  const { title } = progress;
  if (!title)
    return <p class="muted">Not started yet. Your progress shows here once you've played it.</p>;
  const rarest = rarestLeft(list);
  const counts = countsOf(title, list);
  return (
    <>
      <Meter percent={counts.total ? (100 * counts.earned) / counts.total : 0} label="Progress" />
      <GameFigures counts={counts} />
      <p class="hunt-left">{leftIn(counts)}</p>
      {rarest?.unlockedByPercent !== undefined && (
        <p class="muted hunt-rarest">
          The rarest one left
          {rarest.isSecret && !showSecrets ? (
            " is a secret achievement"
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

// --- Up next ---------------------------------------------------------------------------

function UpNext({
  upNext,
  goals,
  active,
  hunt,
  showSecrets,
}: {
  upNext: readonly GoalProgress[];
  goals: readonly Goal[];
  active: readonly string[]; // keys of the goals still being hunted, current first
  hunt: HuntControls;
  showSecrets: boolean;
}) {
  const [said, say] = useState("");
  const refocus = useRef<string | undefined>(undefined);
  const reveal = useRef<string | undefined>(undefined);
  // Places here are 1 on in the active list: the current goal is place 0.
  const move = (from: number, to: number) => {
    const progress = upNext[from];
    if (!progress || to < -1 || to >= upNext.length || to === from) return;
    const place = placeAmong(goals, active, to + 1);
    if (place === undefined) return;
    void hunt.move(progress.key, place);
    const name = shownName(progress, showSecrets);
    say(
      to === -1
        ? `Now hunting ${name}.`
        : `${name} moved to place ${to + 1} of ${upNext.length} in up next.`,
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
    <section
      class="hunt-section"
      aria-labelledby="hunt-next-heading"
      aria-busy={hunt.saving || undefined}
    >
      <h2 id="hunt-next-heading" class="hunt-heading">
        Up next
      </h2>
      <ol class="hunt-list">
        {upNext.map((progress, i) => {
          const name = shownName(progress, showSecrets);
          const { transform, dragging, shifting } = reorder.shift(i);
          return (
            <li
              class={`hunt-row${dragging ? " is-dragging" : ""}${shifting ? " is-shifting" : ""}`}
              key={progress.key}
              data-goal={progress.key}
              style={transform ? { transform } : undefined}
            >
              <GoalPicture progress={progress} width={TILE_ART_WIDTH} />
              <div class="hunt-row-text">
                <a class="hunt-row-name" href={hrefOf(progress)}>
                  {name}
                </a>
                <GoalLine progress={progress} showSecrets={showSecrets} />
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
                          reveal.current = progress.key;
                          move(i, i - 1);
                        }}
                      />
                      <MenuIconAction
                        icon="chevron-down"
                        label="Move down"
                        disabled={i === upNext.length - 1}
                        onClick={() => {
                          reveal.current = progress.key;
                          move(i, i + 1);
                        }}
                      />
                    </MenuRow>
                  )}
                  <HuntButton hunting onToggle={() => hunt.remove(progress.key)} />
                </div>
              </details>
              {upNext.length > 1 && (
                <button
                  type="button"
                  class="drag-handle hunt-handle"
                  data-control={`${progress.key}/handle`}
                  aria-label={`Reorder ${name}`}
                  aria-describedby="hunt-reorder-hint"
                  title="Drag to reorder"
                  onPointerDown={(event) => reorder.start(i, event)}
                  onKeyDown={(event) => {
                    const to = { ArrowUp: i - 1, ArrowDown: i + 1 }[event.key];
                    if (to === undefined || to < 0 || to >= upNext.length) return;
                    event.preventDefault();
                    refocus.current = `${progress.key}/handle`;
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
      <p id="hunt-reorder-hint" class="visually-hidden">
        Drag, or press the up and down arrow keys, to change the order.
      </p>
      <p class="visually-hidden" aria-live="polite">
        {said}
      </p>
    </section>
  );
}

// --- Finished ------------------------------------------------------------------------

function Finished({
  finished,
  hunt,
  showSecrets,
}: {
  finished: readonly GoalProgress[];
  hunt: HuntControls;
  showSecrets: boolean;
}) {
  return (
    <section class="hunt-section" aria-labelledby="hunt-finished-heading">
      <h2 id="hunt-finished-heading" class="hunt-heading">
        <Icon name="check" className="heading-icon" />
        Finished
      </h2>
      <ul class="hunt-list">
        {finished.map((progress) => {
          const name = shownName(progress, showSecrets);
          return (
            <li class="hunt-row is-finished" key={progress.key}>
              <GoalPicture progress={progress} width={TILE_ART_WIDTH} />
              <div class="hunt-row-text">
                <a class="hunt-row-name" href={hrefOf(progress)}>
                  {name}
                </a>
                <GoalLine progress={progress} showSecrets={showSecrets} />
              </div>
              <span class="hunt-done">
                <Icon name="check" label="Finished" />
              </span>
              <details class="menu" data-menu>
                <summary
                  class="menu-button"
                  aria-label={`More options for ${name}`}
                  title="More options"
                >
                  <Icon name="more" />
                </summary>
                <div class="menu-items">
                  <HuntButton hunting onToggle={() => hunt.remove(progress.key)} />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// --- Adding a game ---------------------------------------------------------------------

/** Adding a game to the hunt: your games that aren't finished yet, to search and pick from. */
function GamePicker({
  open,
  onClose,
  titles,
  hunt,
}: {
  open: boolean;
  onClose: () => void;
  titles: readonly Title[];
  hunt: HuntControls;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (open && !box.open) {
      setSearch("");
      box.showModal();
    } else if (!open && box.open) box.close();
  }, [open]);
  const query = search.trim().toLocaleLowerCase("en-GB");
  const games = titles.filter(
    (t) =>
      !isCompleted(t) && t.totalGamerscore > 0 && t.name.toLocaleLowerCase("en-GB").includes(query),
  );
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
        <h2 id="hunt-picker-title">Add a game to your hunt</h2>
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
        <input
          type="search"
          class="picker-search"
          placeholder="Search your games"
          aria-label="Search your games"
          value={search}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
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
                <span class="muted picker-added">
                  <Icon name="check" />
                  Added
                </span>
              ) : (
                <button
                  type="button"
                  class="button-quiet picker-add"
                  onClick={() => hunt.add(gameGoal(t, Date.now()))}
                >
                  <span>
                    <Icon name="plus" />
                    Add<span class="visually-hidden"> {t.name} to your hunt</span>
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
        <p class="muted" aria-live="polite">
          {games.length === 0 ? "No games match." : ""}
        </p>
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
function useAchievementLists(
  library: Library,
  titles: readonly Title[],
  wanted: readonly string[],
): ReadonlyMap<string, readonly Achievement[]> {
  const [lists, setLists] = useState<ReadonlyMap<string, readonly Achievement[]>>(new Map());
  const wantedKey = wanted.join(",");
  useEffect(() => {
    let current = true;
    const byId = new Map(titles.map((t) => [t.titleId, t]));
    (async () => {
      for (const id of wantedKey.split(",")) {
        const title = byId.get(id);
        if (!title) continue;
        try {
          const list = await library.achievements(title);
          if (!current) return;
          setLists((before) => new Map(before).set(id, list));
        } catch {
          // Offline, say: the copy kept with the goal will do for now.
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [library, titles, wantedKey]);
  return lists;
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
  const byId = new Map(titles.map((t) => [t.titleId, t]));
  // The game you're hunting now is the first unfinished game goal, unless an achievement
  // goal comes first: its list only matters if it's current, but finding out needs it.
  const firstGame = goals.find((g) => {
    const title = byId.get(g.titleId);
    return g.kind === "game" && title && !isCompleted(title);
  });
  const wanted = [
    ...new Set([
      ...goals.filter((g): g is AchievementGoal => g.kind === "achievement").map((g) => g.titleId),
      ...(firstGame ? [firstGame.titleId] : []),
    ]),
  ];
  const lists = useAchievementLists(library, titles, wanted);
  const progress = progressOf(goals, titles, lists);
  const active = progress.filter((p) => !p.done);
  const finished = progress.filter((p) => p.done);
  const [current, ...upNext] = active;

  const addButton = (
    <button type="button" class="button-quiet hunt-add" onClick={() => setPicking(true)}>
      <span>
        <Icon name="plus" />
        Add a game
      </span>
    </button>
  );
  return (
    <>
      <div class="section-head hunt-head">
        <h1>Hunt</h1>
        {goals.length > 0 && addButton}
      </div>
      {!hunt.goals ? (
        <p class="muted">Loading your hunt…</p>
      ) : goals.length === 0 ? (
        <div class="hunt-empty">
          <Icon name="target" className="hunt-empty-icon" />
          <h2>Plan what to hunt next</h2>
          <p class="muted">
            Line up the games and achievements you're going for. Your progress comes straight from
            Xbox, so it moves on by itself as you unlock things.
          </p>
          <p class="muted">
            Add a game here, or use <strong>Add to hunt</strong> on any game's page. To hunt a
            single achievement, use the ⋯ menu beside it.
          </p>
          {addButton}
        </div>
      ) : (
        <>
          <p class="muted hunt-intro">
            Progress comes straight from Xbox, so it moves on by itself as you unlock things.
          </p>
          {current ? (
            <NowHunting
              progress={current}
              list={lists.get(current.goal.titleId)}
              hunt={hunt}
              showSecrets={showSecrets}
            />
          ) : (
            <p class="hunt-all-done">
              <Completed /> You've finished everything on your hunt. What's next?
            </p>
          )}
          {upNext.length > 0 && (
            <UpNext
              upNext={upNext}
              goals={goals}
              active={active.map((p) => p.key)}
              hunt={hunt}
              showSecrets={showSecrets}
            />
          )}
          {finished.length > 0 && (
            <Finished finished={finished} hunt={hunt} showSecrets={showSecrets} />
          )}
        </>
      )}
      <GamePicker open={picking} onClose={() => setPicking(false)} titles={titles} hunt={hunt} />
    </>
  );
}
