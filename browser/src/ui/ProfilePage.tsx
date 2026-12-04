/** Your profile: stats, your latest and rarest achievements, and your hall of fame. */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  type GameAchievement,
  HALL_OF_FAME_SLOTS,
  hasUnlocks,
  profileStats,
  rarestFirst,
} from "../profile";
import type { Overview, Progress } from "../session";
import { FIRST_RANGE, rangeStart } from "../timeline";
import { type Achievement, formatPercent, rarity } from "../xbox/achievements";
import { art, TILE_ART_WIDTH, type Title } from "../xbox/titles";
import {
  AchievementCard,
  AchievementMenu,
  CarouselSection,
  formatNumber,
  Gamerscore,
  HallOfFameButton,
  Icon,
  MenuIconAction,
  MenuRow,
  MythicEmblem,
  RarityBadge,
} from "./components";
import type { Loaded } from "./GamePage";
import { ProgressSection } from "./ProgressChart";
import { useDragReorder } from "./useDragReorder";

/** Your hall of fame, and changing it. Entries are undefined until loaded. */
export interface HallOfFameControls {
  entries: GameAchievement[] | undefined;
  /** A new order is still being saved. */
  saving: boolean;
  has: (titleId: string, achievementId: string) => boolean;
  add: (title: Title, achievement: Achievement) => Promise<void>;
  remove: (titleId: string, achievementId: string) => Promise<void>;
  /** Moves the entry at `from` to `to` (0 is first). */
  move: (from: number, to: number) => Promise<void>;
}

/** Fills out the first row, and there's always one at the end to add more (until full). */
export function emptySlots(count: number): number {
  return count >= HALL_OF_FAME_SLOTS ? 0 : Math.max(4 - count, 1);
}

function Stats({ overview }: { overview: Overview }) {
  const stats = profileStats(overview.profile, overview.titles);
  return (
    <section class="kpis" aria-label="Your stats">
      <div class="tile tile-hero">
        <span class="tile-label">Gamerscore</span>
        <Gamerscore value={stats.gamerscore} className="gs tile-value" />
      </div>
      <div class="tile">
        <span class="tile-label">Games played</span>
        <span class="tile-value">{formatNumber(stats.gamesPlayed)}</span>
      </div>
      <div class="tile tile-mythic">
        <span class="tile-label">Mythic games</span>
        <span class="tile-value">
          <MythicEmblem className="tile-emblem" />
          {formatNumber(stats.mythics)}
        </span>
      </div>
      <div class="tile">
        <span class="tile-label">Games completed</span>
        <span class="tile-value">{formatNumber(stats.gamesCompleted)}</span>
      </div>
      <div class="tile">
        <span class="tile-label">Achievements unlocked</span>
        <span class="tile-value">{formatNumber(stats.achievementsUnlocked)}</span>
      </div>
    </section>
  );
}

function RecentUnlocks({ recent }: { recent: Loaded<GameAchievement[]> }) {
  const ready = recent.kind === "ready" && recent.value.length > 0 ? recent.value : undefined;
  return (
    <CarouselSection
      id="recent"
      className="recent"
      heading="Recent unlocks"
      label="recent unlocks"
      items={ready?.map((entry) => (
        <li class="ach-card" key={`${entry.titleId}/${entry.achievement.id}`}>
          <AchievementCard entry={entry} when />
        </li>
      ))}
    >
      <div aria-live="polite" aria-busy={recent.kind === "loading"}>
        <p class="muted">
          {recent.kind === "loading"
            ? "Finding your latest unlocks…"
            : recent.kind === "failed"
              ? "Couldn't load your latest unlocks. Try Refresh."
              : "No unlocks with a date yet."}
        </p>
      </div>
    </CarouselSection>
  );
}

function Showcase({ rarest }: { rarest: Loaded<GameAchievement[]> }) {
  const ready = rarest.kind === "ready" && rarest.value.length > 0 ? rarest.value : undefined;
  return (
    <CarouselSection
      id="showcase"
      className="showcase"
      heading="Your rarest achievements"
      label="rare achievements"
      items={ready?.map((entry) => (
        <li class="ach-card" key={`${entry.titleId}/${entry.achievement.id}`}>
          <AchievementCard entry={entry} />
        </li>
      ))}
    >
      <div aria-live="polite" aria-busy={rarest.kind === "loading"}>
        <p class="muted">
          {rarest.kind === "loading"
            ? "Finding your rarest achievements…"
            : rarest.kind === "failed"
              ? "Couldn't load your rarest achievements. Try Refresh."
              : "No rarity data for your achievements yet."}
        </p>
      </div>
    </CarouselSection>
  );
}

function HallOfFameSection({
  hallOfFame,
  onAdd,
}: {
  hallOfFame: HallOfFameControls;
  onAdd: () => void;
}) {
  const entries = hallOfFame.entries ?? [];
  const [said, say] = useState("");
  // After a move: the control to focus again (moving a card can lose it), and the card to
  // keep in view (a tapped arrow can carry it off the screen).
  const refocus = useRef<string | undefined>(undefined);
  const reveal = useRef<string | undefined>(undefined);
  const move = (from: number, to: number) => {
    const entry = entries[from];
    if (!entry || to < 0 || to >= entries.length || to === from) return;
    void hallOfFame.move(from, to);
    say(`${entry.achievement.name} moved to place ${to + 1} of ${entries.length}.`);
  };
  const reorder = useDragReorder(entries.length, move);
  useEffect(() => {
    if (reveal.current) {
      const card = document.querySelector(`[data-card="${CSS.escape(reveal.current)}"]`);
      const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
      card?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
      reveal.current = undefined;
    }
    if (refocus.current) {
      document
        .querySelector<HTMLElement>(`[data-control="${CSS.escape(refocus.current)}"]`)
        ?.focus();
      refocus.current = undefined;
    }
  });
  const items = [
    ...entries.map((entry, i) => {
      const key = `${entry.titleId}/${entry.achievement.id}`;
      const name = entry.achievement.name;
      const { transform, dragging, shifting } = reorder.shift(i);
      return (
        <li
          class={`ach-card ach-card-hof${dragging ? " is-dragging" : ""}${shifting ? " is-shifting" : ""}`}
          key={key}
          data-card={key}
          style={transform ? { transform } : undefined}
        >
          <AchievementCard entry={entry} />
          <AchievementMenu
            name={name}
            inHall
            onToggle={() => hallOfFame.remove(entry.titleId, entry.achievement.id)}
          >
            {entries.length > 1 && (
              <MenuRow label="Move">
                <MenuIconAction
                  icon="chevron-left"
                  label="Move left"
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                />
                <MenuIconAction
                  icon="chevron-right"
                  label="Move right"
                  disabled={i === entries.length - 1}
                  onClick={() => move(i, i + 1)}
                />
              </MenuRow>
            )}
          </AchievementMenu>
          {entries.length > 1 && (
            <button
              type="button"
              class="drag-handle"
              data-control={`${key}/handle`}
              aria-label={`Reorder ${name}`}
              aria-describedby="hof-reorder-hint"
              title="Drag to reorder"
              onPointerDown={(event) => reorder.start(i, event)}
              onKeyDown={(event) => {
                const to = { ArrowLeft: i - 1, ArrowRight: i + 1 }[event.key];
                if (to === undefined) return;
                event.preventDefault();
                refocus.current = `${key}/handle`;
                move(i, to);
              }}
            >
              <Icon name="grip" />
            </button>
          )}
          {entries.length > 1 && (
            // On a touchscreen, arrows to tap instead of the handle (see styles.css).
            <div class="hof-nudge">
              {(["left", "right"] as const).map((way) => {
                const to = way === "left" ? i - 1 : i + 1;
                return (
                  <button
                    key={way}
                    type="button"
                    class="hof-nudge-button"
                    data-control={`${key}/${way}`}
                    aria-label={`Move ${name} ${way}`}
                    disabled={to < 0 || to >= entries.length}
                    onClick={() => {
                      refocus.current = `${key}/${way}`;
                      reveal.current = key;
                      move(i, to);
                    }}
                  >
                    <Icon name={`chevron-${way}`} />
                  </button>
                );
              })}
            </div>
          )}
        </li>
      );
    }),
    ...Array.from({ length: emptySlots(entries.length) }, (_, i) => (
      <li class="ach-card ach-card-empty" key={`empty-${i}`}>
        <button type="button" class="hof-add" onClick={onAdd}>
          <Icon name="plus" />
          <span>Add an achievement</span>
        </button>
      </li>
    )),
  ];
  return (
    <>
      <CarouselSection
        id="hall-of-fame"
        className="hall-of-fame"
        heading={
          <>
            <Icon name="laurel" className="heading-icon" />
            Hall of fame
          </>
        }
        label="hall of fame achievements"
        busy={hallOfFame.saving}
        items={hallOfFame.entries ? items : undefined}
      >
        <p class="muted">Loading your hall of fame…</p>
      </CarouselSection>
      <p id="hof-reorder-hint" class="visually-hidden">
        Drag, or press the left and right arrow keys, to move it along the row.
      </p>
      <p class="visually-hidden" aria-live="polite">
        {said}
      </p>
    </>
  );
}

/** Adding to the hall of fame: pick a game, then one of its unlocked achievements. */
function Picker({
  open,
  onClose,
  titles,
  loadUnlocked,
  hallOfFame,
}: {
  open: boolean;
  onClose: () => void;
  titles: readonly Title[];
  loadUnlocked: (title: Title) => Promise<Achievement[]>;
  hallOfFame: HallOfFameControls;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [game, setGame] = useState<Title>();
  const [search, setSearch] = useState("");
  const [unlocked, setUnlocked] = useState<Loaded<Achievement[]>>({ kind: "loading" });

  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (open && !box.open) {
      setGame(undefined);
      setSearch("");
      box.showModal();
    } else if (!open && box.open) box.close();
  }, [open]);

  useEffect(() => {
    if (!game) return;
    let current = true;
    setUnlocked({ kind: "loading" });
    loadUnlocked(game).then(
      (value) => current && setUnlocked({ kind: "ready", value: rarestFirst(value) }),
      () => current && setUnlocked({ kind: "failed", message: "" }),
    );
    return () => {
      current = false;
    };
  }, [game, loadUnlocked]);

  const query = search.trim().toLocaleLowerCase("en-GB");
  const games = titles
    .filter(hasUnlocks)
    .filter((t) => t.name.toLocaleLowerCase("en-GB").includes(query));

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (the browser does that)
    <dialog
      class="picker"
      ref={dialog}
      aria-labelledby="picker-title"
      onClose={onClose}
      // Clicking the backdrop (outside the box) closes it too.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div class="picker-head">
        <h2 id="picker-title">Add to hall of fame</h2>
        <button
          type="button"
          class="button-quiet picker-close"
          aria-label="Close"
          onClick={onClose}
        >
          <Icon name="cross" />
        </button>
      </div>
      <div class="picker-body" aria-live="polite">
        {game ? (
          <>
            <button
              type="button"
              class="button-quiet picker-back"
              onClick={() => setGame(undefined)}
            >
              <Icon name="arrow-left" />
              All games
            </button>
            <h3 class="picker-game">{game.name}</h3>
            {unlocked.kind === "loading" && <p class="muted">Loading…</p>}
            {unlocked.kind === "failed" && (
              <p class="muted">
                Couldn't load this game's unlocked achievements. Try again in a moment.
              </p>
            )}
            {unlocked.kind === "ready" && (
              <ul class="picker-list">
                {unlocked.value.map((a) => (
                  <li class="picker-row picker-achievement" key={a.id}>
                    {a.iconUrl ? (
                      <img src={a.iconUrl} alt="" loading="lazy" />
                    ) : (
                      <div class="icon-placeholder" aria-hidden="true">
                        <Icon name="trophy" />
                      </div>
                    )}
                    <span class="picker-row-text">
                      <strong>{a.name}</strong>
                      <span class="muted">
                        {a.unlockedByPercent !== undefined &&
                          `${formatPercent(a.unlockedByPercent)} of gamers`}
                      </span>
                      <RarityBadge rarity={rarity(a)} />
                    </span>
                    {hallOfFame.has(game.titleId, a.id) ? (
                      <span class="muted picker-added">
                        <Icon name="check" />
                        Added
                      </span>
                    ) : (
                      <HallOfFameButton
                        inHall={false}
                        className="button-quiet picker-add"
                        short
                        onToggle={() => hallOfFame.add(game, a)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <input
              type="search"
              class="picker-search"
              placeholder="Search your games"
              aria-label="Search your games"
              value={search}
              onInput={(event) => setSearch(event.currentTarget.value)}
            />
            <ul class="picker-list">
              {games.map((t) => {
                const image = art(t.imageUrl, TILE_ART_WIDTH);
                return (
                  <li key={t.titleId}>
                    <button type="button" class="picker-row" onClick={() => setGame(t)}>
                      {image ? (
                        <img src={image} alt="" loading="lazy" />
                      ) : (
                        <div class="icon-placeholder" aria-hidden="true">
                          <Icon name="gamepad" />
                        </div>
                      )}
                      <span class="picker-row-text">
                        <strong>{t.name}</strong>
                        <span class="muted">{formatNumber(t.currentAchievements)} unlocked</span>
                      </span>
                      <Icon name="chevron-right" />
                    </button>
                  </li>
                );
              })}
            </ul>
            {games.length === 0 && <p class="muted">No games match.</p>}
          </>
        )}
      </div>
    </dialog>
  );
}

export function ProfilePage({
  overview,
  loadRecent,
  loadRarest,
  loadProgress,
  loadUnlocked,
  hallOfFame,
}: {
  overview: Overview;
  loadRecent: (titles: readonly Title[]) => Promise<GameAchievement[]>;
  loadRarest: (titles: readonly Title[]) => Promise<GameAchievement[]>;
  loadProgress: (titles: readonly Title[], since?: number) => Promise<Progress>;
  loadUnlocked: (title: Title) => Promise<Achievement[]>;
  hallOfFame: HallOfFameControls;
}) {
  const [recent, setRecent] = useState<Loaded<GameAchievement[]>>({ kind: "loading" });
  const [rarest, setRarest] = useState<Loaded<GameAchievement[]>>({ kind: "loading" });
  const [quickProgress, setQuickProgress] = useState<Loaded<Progress>>({ kind: "loading" });
  const [progress, setProgress] = useState<Loaded<Progress>>({ kind: "loading" });
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    let current = true;
    loadRecent(overview.titles).then(
      (value) => current && setRecent({ kind: "ready", value }),
      () => current && setRecent({ kind: "failed", message: "" }),
    );
    return () => {
      current = false;
    };
  }, [overview.titles, loadRecent]);

  useEffect(() => {
    let current = true;
    loadRarest(overview.titles).then(
      (value) => current && setRarest({ kind: "ready", value }),
      () => current && setRarest({ kind: "failed", message: "" }),
    );
    return () => {
      current = false;
    };
  }, [overview.titles, loadRarest]);

  useEffect(() => {
    let current = true;
    // The first range only needs the games played in it, so it's drawn first; the rest of
    // your history loads after it, for the longer ranges.
    const load = async (since: number | undefined, set: (value: Loaded<Progress>) => void) => {
      try {
        const value = await loadProgress(overview.titles, since);
        if (current) set({ kind: "ready", value });
        return value;
      } catch {
        if (current) set({ kind: "failed", message: "" });
      }
    };
    (async () => {
      const quick = await load(rangeStart(FIRST_RANGE, Date.now()), setQuickProgress);
      if (!current) return;
      // It may have needed every game anyway, and then it's the full history.
      if (quick && quick.since === undefined) setProgress({ kind: "ready", value: quick });
      else await load(undefined, setProgress);
    })();
    return () => {
      current = false;
    };
  }, [overview.titles, loadProgress]);

  return (
    <>
      <h1 class="visually-hidden">Your profile</h1>
      <Stats overview={overview} />
      <RecentUnlocks recent={recent} />
      <Showcase rarest={rarest} />
      <HallOfFameSection hallOfFame={hallOfFame} onAdd={() => setPicking(true)} />
      <ProgressSection quick={quickProgress} full={progress} gamesPlayed={overview.titles.length} />
      <Picker
        open={picking}
        onClose={() => setPicking(false)}
        titles={overview.titles}
        loadUnlocked={loadUnlocked}
        hallOfFame={hallOfFame}
      />
    </>
  );
}
