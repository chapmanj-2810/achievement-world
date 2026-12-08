/** A game's page: its banner and progress, then every achievement. */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { OfflineError } from "../errors";
import { achievementGoal, achievementGoalKey, gameGoal, gameGoalKey } from "../hunt";
import type { GameDetails, Library } from "../session";
import {
  matchesTagFilter,
  TAG_FILTER_GROUPS,
  TAG_FILTER_LABELS,
  TAG_FILTERS,
  TAG_LABELS,
  TAGS,
  type Tag,
  type TagFilter,
} from "../tags";
import { type Achievement, formatPercent, rarity, sortForDisplay } from "../xbox/achievements";
import { art, isCompleted, playOn, type Title } from "../xbox/titles";
import {
  AchievementIcon,
  AchievementMenu,
  CheckDropdown,
  Completed,
  formatDate,
  formatNumber,
  Gamerscore,
  HallOfFameBadge,
  Icon,
  Meter,
  MythicFrame,
  PlatformBadge,
  RarityBadge,
  Segmented,
  Select,
  scrolling,
  TagBadges,
  TagChoices,
} from "./components";
import { HuntButton, type HuntControls, HuntingBadge } from "./HuntPage";
import type { HallOfFameControls } from "./ProfilePage";

export const GAME_ART_WIDTH = 800; // px: about twice the size shown

type Show = "all" | "unlocked" | "locked";
const SHOW_OPTIONS = [
  ["all", "All"],
  ["unlocked", "Unlocked"],
  ["locked", "Locked"],
] as const;

/** Your tags, and switching them on and off (see tags.ts). */
export interface TagControls {
  of: (titleId: string, achievementId: string) => Tag[];
  /** Switches a tag on or off for one or more of a game's achievements at once. */
  toggle: (titleId: string, achievementIds: readonly string[], tag: Tag, on: boolean) => void;
}

export const NO_TAGS: TagControls = { of: () => [], toggle: () => {} };

/** "Multiplayer", "Multiplayer and DLC", "Multiplayer, Offline Co-op and DLC". */
function listOf(filters: readonly TagFilter[]): string {
  const labels = filters.map((filter) => TAG_FILTER_LABELS[filter]);
  return labels.length < 2
    ? labels.join("")
    : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

/** What's on show: "12 achievements", "2 locked achievements, hiding Multiplayer and DLC". */
export function summary(count: number, show: Show, hidden: readonly TagFilter[]): string {
  const which = show === "all" ? "" : ` ${show}`;
  const hiding = hidden.length > 0 ? `, hiding ${listOf(hidden)}` : "";
  return `${count}${which} ${count === 1 ? "achievement" : "achievements"}${hiding}`;
}

/**
 * The tag filter's button: "All tags", "Only DLC", "Only Multiplayer", "Multiplayer · DLC",
 * "DLC · No Offline Co-op". Each group that isn't all ticked says what's left of it, with any
 * "No…" last, so it can't read as "No Offline Co-op or DLC".
 */
export function tagFilterSummary(hidden: readonly TagFilter[]): string {
  const parts = TAG_FILTER_GROUPS.flatMap(({ filters }) => {
    const ticked = filters.filter((filter) => !hidden.includes(filter));
    const unticked = filters.filter((filter) => hidden.includes(filter));
    if (unticked.length === 0) return [];
    if (ticked.length === 1) return [TAG_FILTER_LABELS[ticked[0] as TagFilter]];
    return [`No ${listOf(unticked)}`];
  });
  parts.sort((a, b) => Number(a.startsWith("No ")) - Number(b.startsWith("No ")));
  if (parts.length === 0) return "All tags";
  if (parts.length === 1 && !parts[0]?.startsWith("No ")) return `Only ${parts[0]}`;
  return parts.join(" · ");
}
type AchievementSort = "default" | "rarest" | "common";
const SORT_OPTIONS = [
  ["default", "Recently unlocked"],
  ["rarest", "Rarest first"],
  ["common", "Most common first"],
] as const;

/** Recently unlocked (the default), or by how many gamers unlocked each; those without go last. */
export function sortAchievements(
  achievements: readonly Achievement[],
  sort: AchievementSort,
): Achievement[] {
  const shown = sortForDisplay(achievements);
  if (sort === "default") return shown;
  const order = new Map(shown.map((a, i) => [a, i]));
  return shown.sort((a, b) => {
    const ra = a.unlockedByPercent;
    const rb = b.unlockedByPercent;
    const tie = (order.get(a) ?? 0) - (order.get(b) ?? 0);
    if (ra === undefined || rb === undefined)
      return Number(ra === undefined) - Number(rb === undefined) || tie;
    return (sort === "rarest" ? ra - rb : rb - ra) || tie;
  });
}

/** "[Rare] 4.1% of gamers unlocked this". */
function RarityLine({ achievement }: { achievement: Achievement }) {
  if (achievement.unlockedByPercent === undefined) return null;
  return (
    <p class="rarity">
      <RarityBadge rarity={rarity(achievement)} />
      <span class="muted">
        {formatPercent(achievement.unlockedByPercent)} of gamers unlocked this
      </span>
    </p>
  );
}

function Status({ achievement }: { achievement: Achievement }) {
  return (
    <div class="achievement-meta">
      <Gamerscore value={achievement.gamerscore} className="gs gs-strong" />
      <span class="muted">
        {achievement.isUnlocked ? (
          <span class="status status-unlocked">
            <Icon name="trophy" />
            {achievement.unlockedAt ? formatDate(achievement.unlockedAt) : "Unlocked"}
          </span>
        ) : (
          <span class="status">
            <Icon name="lock" />
            Locked
          </span>
        )}
      </span>
    </div>
  );
}

/** While selecting several achievements to tag at once: whether this one is picked. */
interface Picking {
  picked: boolean;
  onPick: (picked: boolean) => void;
}

function PickBox({ name, picking }: { name: string; picking: Picking }) {
  return (
    // Clicks here aren't clicks on the row (which reveals a secret).
    // biome-ignore lint/a11y/useKeyWithClickEvents: only stops the row's click
    <label class="pick" onClick={(event) => event.stopPropagation()}>
      <input
        type="checkbox"
        checked={picking.picked}
        onChange={(event) => picking.onPick(event.currentTarget.checked)}
      />
      <span class="visually-hidden">Select {name}</span>
    </label>
  );
}

/**
 * The three-dots menu: your tags, then your hunt (while it's locked) or the hall of fame
 * (once unlocked).
 */
function RowMenu({
  title,
  achievement,
  hallOfFame,
  hunt,
  tags,
}: {
  title: Title;
  achievement: Achievement;
  hallOfFame: HallOfFameControls;
  hunt: HuntControls;
  tags: TagControls;
}) {
  const inHall = hallOfFame.has(title.titleId, achievement.id);
  const huntKey = achievementGoalKey(title.titleId, achievement.id);
  const hunting = hunt.has(huntKey);
  return (
    <AchievementMenu
      name={
        achievement.isSecret && !achievement.isUnlocked
          ? "this secret achievement"
          : achievement.name
      }
      inHall={inHall}
      // Only unlocked achievements can go in the hall of fame.
      onToggle={
        achievement.isUnlocked
          ? () =>
              inHall
                ? hallOfFame.remove(title.titleId, achievement.id)
                : hallOfFame.add(title, achievement)
          : undefined
      }
    >
      <TagChoices
        tags={tags.of(title.titleId, achievement.id)}
        onToggle={(tag, on) => tags.toggle(title.titleId, [achievement.id], tag, on)}
      />
      {/* Once it's unlocked, there's nothing left to hunt; one already on it can come off. */}
      {(!achievement.isUnlocked || hunting) && (
        <HuntButton
          hunting={hunting}
          onToggle={() =>
            hunting
              ? hunt.remove(huntKey)
              : hunt.add(achievementGoal(title, achievement, Date.now()))
          }
        />
      )}
    </AchievementMenu>
  );
}

/** A locked secret: spoiler-free until clicked. Rarity isn't a spoiler, so it always shows. */
function SecretRow({
  title,
  achievement,
  hallOfFame,
  hunt,
  tags,
  picking,
}: {
  title: Title;
  achievement: Achievement;
  hallOfFame: HallOfFameControls;
  hunt: HuntControls;
  tags: TagControls;
  picking: Picking | undefined;
}) {
  const [revealed, setRevealed] = useState(false);
  const toggle = () => setRevealed(!revealed);
  return (
    // The whole row is a click target, not just the button (which is there for keyboards).
    // Clicks that end a text selection are ignored, so copying the description works.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Reveal button is the keyboard route
    <li
      id={`achievement-${achievement.id}`}
      class={`achievement is-locked is-hidden-secret${revealed ? " is-revealed" : ""}${picking?.picked ? " is-picked" : ""}`}
      onClick={() => {
        if (!window.getSelection()?.toString()) toggle();
      }}
    >
      {picking && (
        <PickBox name={revealed ? achievement.name : "this secret achievement"} picking={picking} />
      )}
      {revealed ? (
        <AchievementIcon url={achievement.iconUrl} lazy={false} />
      ) : (
        <div class="icon-placeholder" aria-hidden="true">
          <Icon name="eye-off" />
        </div>
      )}
      <div class="achievement-text">
        {revealed ? (
          <div id={`secret-${achievement.id}`}>
            <h3>
              {achievement.name} <span class="badge badge-secret">Secret</span>
            </h3>
            <p class="muted">{achievement.description}</p>
          </div>
        ) : (
          <div>
            <h3>Secret achievement</h3>
            <p class="muted">Hidden to avoid spoilers.</p>
          </div>
        )}
        <RarityLine achievement={achievement} />
        <TagBadges tags={tags.of(title.titleId, achievement.id)} />
      </div>
      <button
        class="button-quiet secret-toggle"
        type="button"
        aria-expanded={revealed}
        aria-controls={`secret-${achievement.id}`}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        <span>
          <Icon name={revealed ? "eye-off" : "eye"} />
          {revealed ? "Hide" : "Reveal"}
        </span>
      </button>
      <Status achievement={achievement} />
      {/* Clicks in the menu aren't clicks on the row. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only stops the row's click */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div class="menu-holder" onClick={(event) => event.stopPropagation()}>
        <RowMenu
          title={title}
          achievement={achievement}
          hallOfFame={hallOfFame}
          hunt={hunt}
          tags={tags}
        />
      </div>
    </li>
  );
}

function AchievementRow({
  title,
  achievement,
  hallOfFame,
  hunt,
  tags,
  picking,
  isTarget,
  showSecrets,
}: {
  title: Title;
  achievement: Achievement;
  hallOfFame: HallOfFameControls;
  hunt: HuntControls;
  tags: TagControls;
  picking: Picking | undefined;
  isTarget: boolean;
  showSecrets: boolean; // your setting: locked secrets show like the rest
}) {
  if (achievement.isSecret && !achievement.isUnlocked && !showSecrets)
    return (
      <SecretRow
        title={title}
        achievement={achievement}
        hallOfFame={hallOfFame}
        hunt={hunt}
        tags={tags}
        picking={picking}
      />
    );
  const hunting = hunt.has(achievementGoalKey(title.titleId, achievement.id));
  const inHall = hallOfFame.has(title.titleId, achievement.id);
  return (
    <li
      id={`achievement-${achievement.id}`}
      class={`achievement${achievement.isUnlocked ? "" : " is-locked"}${isTarget ? " is-target" : ""}${picking?.picked ? " is-picked" : ""}`}
    >
      {picking && <PickBox name={achievement.name} picking={picking} />}
      <AchievementIcon url={achievement.iconUrl} />
      <div class="achievement-text">
        <h3>
          {achievement.name}
          {achievement.isSecret && !achievement.isUnlocked && (
            <>
              {" "}
              <span class="badge badge-secret">Secret</span>
            </>
          )}
          {inHall && (
            <>
              {" "}
              <HallOfFameBadge />
            </>
          )}
          {hunting && !achievement.isUnlocked && (
            <>
              {" "}
              <HuntingBadge />
            </>
          )}
        </h3>
        <p class="muted">{achievement.description}</p>
        <RarityLine achievement={achievement} />
        <TagBadges tags={tags.of(title.titleId, achievement.id)} />
      </div>
      <Status achievement={achievement} />
      <RowMenu
        title={title}
        achievement={achievement}
        hallOfFame={hallOfFame}
        hunt={hunt}
        tags={tags}
      />
    </li>
  );
}

/**
 * While selecting: how many are picked, and buttons to tag them all at once. A tag every
 * picked achievement already has shows ticked, and takes it off them all.
 */
function SelectionBar({
  picked,
  shown,
  tagsOfPicked,
  onAll,
  onNone,
  onTag,
  onDone,
}: {
  picked: number;
  shown: number;
  tagsOfPicked: readonly (readonly Tag[])[];
  onAll: () => void;
  onNone: () => void;
  onTag: (tag: Tag, on: boolean) => void;
  onDone: () => void;
}) {
  return (
    <div class="selection-bar">
      <div class="selection-count">
        <span aria-live="polite">{picked} selected</span>
        {picked < shown ? (
          <button type="button" class="text-button" onClick={onAll}>
            Select all {shown}
          </button>
        ) : (
          <button type="button" class="text-button" onClick={onNone}>
            Clear
          </button>
        )}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as elsewhere */}
      <div class="selection-tags" role="group" aria-label="Tag the selected achievements">
        {TAGS.map((tag) => {
          const all = picked > 0 && tagsOfPicked.every((t) => t.includes(tag));
          return (
            <button
              type="button"
              key={tag}
              class="button-quiet"
              aria-pressed={all}
              disabled={picked === 0}
              title={all ? `Take ${TAG_LABELS[tag]} off these` : `Tag these ${TAG_LABELS[tag]}`}
              onClick={() => onTag(tag, !all)}
            >
              <Icon name={all ? "check" : "plus"} />
              {TAG_LABELS[tag]}
            </button>
          );
        })}
      </div>
      <button type="button" class="button-quiet selection-done" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

/** The achievement named in the address (…#achievement-123), arriving from a card. */
function useTargetAchievement(ready: boolean): string | undefined {
  const [target] = useState(() => /^#achievement-(.+)$/.exec(location.hash)?.[1]);
  useLayoutEffect(() => {
    // In the middle of the screen: clear of the top bar, however tall it is (two rows on phones).
    if (ready && target)
      document.getElementById(`achievement-${target}`)?.scrollIntoView({ block: "center" });
  }, [ready, target]);
  return target;
}

/**
 * The game's description. On phones a long one is cut to a few lines (see styles.css), with
 * a button to show the rest; the button only appears when something is actually cut.
 */
function Description({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const paragraph = ref.current;
    if (!paragraph || expanded) return;
    const measure = () => setCut(paragraph.scrollHeight > paragraph.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [expanded]);
  return (
    <div class="game-description-block">
      <p id="game-description" ref={ref} class={`game-description${expanded ? "" : " is-clamped"}`}>
        {text}
      </p>
      {(cut || expanded) && (
        <button
          type="button"
          class="text-button"
          aria-expanded={expanded}
          aria-controls="game-description"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

/** Far down a long list on a phone: a button back to the top (shown by styles.css). */
function BackToTop() {
  const [far, setFar] = useState(false);
  useEffect(() => {
    const check = () => setFar(window.scrollY > window.innerHeight * 1.5);
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, []);
  return (
    <button
      type="button"
      class="back-to-top"
      hidden={!far}
      onClick={() => {
        window.scrollTo({ top: 0, behavior: scrolling() });
      }}
    >
      <Icon name="arrow-up" />
      <span class="visually-hidden">Back to the top</span>
    </button>
  );
}

function Hero({
  title,
  details,
  achievements,
  hunt,
}: {
  title: Title;
  details: GameDetails | undefined;
  achievements: readonly Achievement[] | undefined;
  hunt: HuntControls;
}) {
  const hunting = hunt.has(gameGoalKey(title.titleId));
  const boxArt = art(title.imageUrl, GAME_ART_WIDTH);
  const backdrop = details?.bannerUrl ?? (details ? boxArt : undefined);
  // Until the achievements arrive, the figures come from the game list.
  const unlocked = achievements?.filter((a) => a.isUnlocked);
  const count = achievements ? achievements.length : title.totalAchievements;
  const unlockedCount = unlocked ? unlocked.length : title.currentAchievements;
  const earned = unlocked
    ? unlocked.reduce((sum, a) => sum + a.gamerscore, 0)
    : title.currentGamerscore;
  const total = achievements
    ? achievements.reduce((sum, a) => sum + a.gamerscore, 0)
    : title.totalGamerscore;
  const allUnlocked = count > 0 && unlockedCount === count;
  return (
    <section class={`game-hero${title.isMythic ? " is-mythic" : ""}`}>
      {backdrop && (
        // A store screenshot when there is one; otherwise a blurred box art.
        <img
          class={`hero-backdrop${details?.bannerUrl ? "" : " hero-backdrop-blur"}`}
          src={backdrop}
          alt=""
          aria-hidden="true"
        />
      )}
      {boxArt && (
        <div class="art">
          <img class="art-image" src={boxArt} alt="" />
          {title.isMythic && <MythicFrame />}
        </div>
      )}
      <div class="game-hero-info">
        <h1>{title.name}</h1>
        {details?.description && <Description text={details.description} />}
        <div class="game-card-meta">
          <Platform title={title} />
          {title.isMythic && (
            <span class="badge badge-mythic">
              <Icon name="star" />
              Mythic
            </span>
          )}
          {title.lastPlayed && (
            <span class="muted">Last played {formatDate(title.lastPlayed)}</span>
          )}
        </div>
        {!allUnlocked && (
          <Meter
            percent={count ? (100 * unlockedCount) / count : 0}
            label="Achievements unlocked"
          />
        )}
        <p class="figures">
          {allUnlocked && <Completed />}
          {count > 0 && (
            <span>
              <strong>{unlockedCount}</strong> / {count} achievements
            </span>
          )}
          <span class="gs muted">
            <Icon name="gamerscore" label="Gamerscore" className="icon-gs" />
            <strong>{formatNumber(earned)}</strong>
            {total ? ` / ${formatNumber(total)}` : ""}
          </span>
        </p>
        {/* A finished game has nothing left to hunt; one already on your hunt can come off. */}
        {(hunting || (!isCompleted(title) && title.totalGamerscore > 0)) && hunt.goals && (
          <HuntButton
            hunting={hunting}
            className="button-quiet hunt-toggle"
            what="this game"
            onToggle={() =>
              hunting
                ? hunt.remove(gameGoalKey(title.titleId))
                : hunt.add(gameGoal(title, Date.now()))
            }
          />
        )}
      </div>
    </section>
  );
}

/** The platform badge, and whether an Xbox 360 game plays on current consoles. */
function Platform({ title }: { title: Title }) {
  const where = title.generation === "xbox360" && playOn(title);
  return (
    <>
      <PlatformBadge title={title} />
      {where === "series" && (
        <span class="badge badge-bc" title="Plays on Xbox Series X|S and Xbox One">
          <Icon name="check" />
          Backward compatible
        </span>
      )}
      {where === "xbox360" && (
        <span class="badge badge-360-only" title="Needs an Xbox 360">
          <Icon name="cross" />
          Not backward compatible
        </span>
      )}
    </>
  );
}

export type Loaded<T> =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; value: T };

export function GamePage({
  title,
  library,
  hallOfFame,
  hunt,
  tags = NO_TAGS,
  showSecrets = false,
}: {
  title: Title | undefined;
  library: Library;
  hallOfFame: HallOfFameControls;
  hunt: HuntControls;
  tags?: TagControls;
  showSecrets?: boolean;
}) {
  const [achievements, setAchievements] = useState<Loaded<Achievement[]>>({
    kind: "loading",
  });
  // Arriving at an achievement from a card, the unlocked ones already on this device are
  // shown (and scrolled to) while the full list loads from Xbox. Unlocked ones come first,
  // so the locked ones then join underneath without moving anything above them.
  const [early, setEarly] = useState<Achievement[]>();
  const [details, setDetails] = useState<GameDetails>();
  const [show, setShow] = useState<Show>("all");
  const [sort, setSort] = useState<AchievementSort>("default");
  // What's hidden by the tag filter (see TAG_FILTERS).
  const [hiddenTags, setHiddenTags] = useState<readonly TagFilter[]>([]);
  // Selecting several achievements to tag at once (undefined: not selecting).
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const target = useTargetAchievement(achievements.kind === "ready" || early !== undefined);

  useEffect(() => {
    if (!title) return;
    let current = true;
    setAchievements({ kind: "loading" });
    setEarly(undefined);
    setDetails(undefined);
    setPicked(undefined);
    if (target) {
      library.keptUnlocked(title).then(
        (value) => current && value?.some((a) => a.id === target) && setEarly(value),
        () => {}, // just a head start: the full list follows anyway
      );
    }
    library.achievements(title).then(
      (value) => current && setAchievements({ kind: "ready", value }),
      (error: unknown) =>
        current &&
        setAchievements({
          kind: "failed",
          message:
            error instanceof OfflineError
              ? "You're offline, and this game hasn't been opened on this device yet."
              : `Couldn't load this game's achievements: ${error instanceof Error ? error.message : String(error)} Try Refresh.`,
        }),
    );
    library.details(title).then((value) => current && setDetails(value));
    return () => {
      current = false;
    };
  }, [title, target, library]);

  const back = (
    <a class="back" href="/">
      <Icon name="arrow-left" />
      All games
    </a>
  );
  if (!title) {
    return (
      <>
        {back}
        <p class="empty">That game isn't in your history.</p>
      </>
    );
  }

  const list = achievements.kind === "ready" ? achievements.value : undefined;
  // Only the early ones, until the full list is here: shown as they come, with the controls
  // waiting (but in place, so nothing moves when they're ready).
  const partial = !list && achievements.kind === "loading" ? early : undefined;
  // The tag filter only shows once something in this game is tagged.
  const tagged = title && list?.some((a) => tags.of(title.titleId, a.id).length > 0);
  const hidden = tagged ? hiddenTags : [];
  const shown = list
    ? sortAchievements(list, sort).filter(
        (a) =>
          (show === "all" || (show === "unlocked") === a.isUnlocked) &&
          matchesTagFilter(tags.of(title.titleId, a.id), hidden),
      )
    : partial
      ? sortForDisplay(partial)
      : [];
  const rows = list ?? partial;
  // Only the ones on show count: changing the filters leaves the hidden ones out.
  const pickedShown = picked && list ? shown.filter((a) => picked.has(a.id)) : [];
  const pick = (ids: readonly string[], on: boolean) =>
    setPicked((before) => {
      const after = new Set(before);
      for (const id of ids) on ? after.add(id) : after.delete(id);
      return after;
    });
  return (
    <>
      {back}
      <Hero title={title} details={details} achievements={list} hunt={hunt} />
      {achievements.kind === "loading" && !partial && (
        <p class="muted" aria-live="polite">
          Loading achievements…
        </p>
      )}
      {achievements.kind === "failed" && (
        <p class="error" role="alert">
          {achievements.message}
        </p>
      )}
      {list && list.length === 0 && <p class="empty">This game has no achievements.</p>}
      {rows && rows.length > 0 && (
        <>
          <div class="list-controls">
            <Segmented
              label="Show"
              value={show}
              options={SHOW_OPTIONS}
              onChange={setShow}
              disabled={!list}
            />
            <div class="list-controls-right">
              <Select
                label="Sort achievements"
                value={sort}
                options={SORT_OPTIONS}
                onChange={setSort}
                disabled={!list}
              />
              {tagged && (
                <CheckDropdown
                  label="Filter by your tags"
                  summary={tagFilterSummary(hidden)}
                  groups={TAG_FILTER_GROUPS.map(({ heading, filters }) => ({
                    heading,
                    options: filters.map((filter) => [filter, TAG_FILTER_LABELS[filter]] as const),
                  }))}
                  ticked={TAG_FILTERS.filter((filter) => !hidden.includes(filter))}
                  onChange={(shown) =>
                    setHiddenTags(TAG_FILTERS.filter((filter) => !shown.includes(filter)))
                  }
                />
              )}
            </div>
          </div>
          {/* In place (but waiting) while arriving at an achievement, so nothing moves. */}
          <div class="list-summary">
            <p class="muted" aria-live="polite">
              {list ? summary(shown.length, show, hidden) : "\u00a0"}
            </p>
            <button
              type="button"
              class="list-action"
              disabled={!list}
              onClick={() => setPicked(picked ? undefined : new Set())}
            >
              {picked ? (
                "Cancel"
              ) : (
                <>
                  <Icon name="select" />
                  Select
                </>
              )}
            </button>
          </div>
          <ul class="achievement-list">
            {shown.map((a) => (
              <AchievementRow
                title={title}
                achievement={a}
                hallOfFame={hallOfFame}
                hunt={hunt}
                tags={tags}
                picking={
                  picked && list
                    ? {
                        picked: picked.has(a.id),
                        onPick: (on) => pick([a.id], on),
                      }
                    : undefined
                }
                isTarget={a.id === target}
                showSecrets={showSecrets}
                key={a.id}
              />
            ))}
          </ul>
          {list && shown.length === 0 && <p class="empty">No achievements match.</p>}
          {partial && (
            <p class="muted" aria-live="polite">
              Loading the rest of the achievements…
            </p>
          )}
          {picked && list && (
            <SelectionBar
              picked={pickedShown.length}
              shown={shown.length}
              tagsOfPicked={pickedShown.map((a) => tags.of(title.titleId, a.id))}
              onAll={() =>
                pick(
                  shown.map((a) => a.id),
                  true,
                )
              }
              onNone={() => setPicked(new Set())}
              onTag={(tag, on) =>
                tags.toggle(
                  title.titleId,
                  pickedShown.map((a) => a.id),
                  tag,
                  on,
                )
              }
              onDone={() => setPicked(undefined)}
            />
          )}
          {!picked && <BackToTop />}
        </>
      )}
    </>
  );
}
