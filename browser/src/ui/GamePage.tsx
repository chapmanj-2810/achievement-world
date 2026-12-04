/** A game's page: its banner and progress, then every achievement. */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { OfflineError } from "../errors";
import type { GameDetails } from "../session";
import { type Achievement, formatPercent, rarity, sortForDisplay } from "../xbox/achievements";
import { art, playOn, type Title } from "../xbox/titles";
import {
  AchievementMenu,
  Completed,
  formatDate,
  formatNumber,
  HallOfFameBadge,
  Icon,
  Meter,
  MythicEmblem,
  RarityBadge,
  Select,
} from "./components";
import type { HallOfFameControls } from "./ProfilePage";

export const GAME_ART_WIDTH = 800; // px: about twice the size shown

type Show = "all" | "unlocked" | "locked";
type AchievementSort = "default" | "rarest" | "common";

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

function AchievementIcon({ url, lazy = true }: { url: string | undefined; lazy?: boolean }) {
  return url ? (
    <img src={url} alt="" {...(lazy ? { loading: "lazy" as const } : {})} />
  ) : (
    <div class="icon-placeholder" aria-hidden="true">
      <Icon name="trophy" />
    </div>
  );
}

function Status({ achievement }: { achievement: Achievement }) {
  return (
    <div class="achievement-meta">
      <span class="gs gs-strong">
        <Icon name="gamerscore" label="Gamerscore" className="icon-gs" />
        {formatNumber(achievement.gamerscore)}
      </span>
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

/** A locked secret: spoiler-free until clicked. Rarity isn't a spoiler, so it always shows. */
function SecretRow({ achievement }: { achievement: Achievement }) {
  const [revealed, setRevealed] = useState(false);
  const toggle = () => setRevealed(!revealed);
  return (
    // The whole row is a click target, not just the button (which is there for keyboards).
    // Clicks that end a text selection are ignored, so copying the description works.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Reveal button is the keyboard route
    <li
      id={`achievement-${achievement.id}`}
      class={`achievement is-locked is-hidden-secret${revealed ? " is-revealed" : ""}`}
      onClick={() => {
        if (!window.getSelection()?.toString()) toggle();
      }}
    >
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
    </li>
  );
}

function AchievementRow({
  title,
  achievement,
  hallOfFame,
  isTarget,
  showSecrets,
}: {
  title: Title;
  achievement: Achievement;
  hallOfFame: HallOfFameControls;
  isTarget: boolean;
  showSecrets: boolean; // your setting: locked secrets show like the rest
}) {
  if (achievement.isSecret && !achievement.isUnlocked && !showSecrets)
    return <SecretRow achievement={achievement} />;
  const inHall = hallOfFame.has(title.titleId, achievement.id);
  return (
    <li
      id={`achievement-${achievement.id}`}
      class={`achievement${achievement.isUnlocked ? "" : " is-locked"}${isTarget ? " is-target" : ""}`}
    >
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
        </h3>
        <p class="muted">{achievement.description}</p>
        <RarityLine achievement={achievement} />
      </div>
      <Status achievement={achievement} />
      {/* Only unlocked achievements can go in the hall of fame. */}
      {achievement.isUnlocked && (
        <AchievementMenu
          name={achievement.name}
          inHall={inHall}
          onToggle={() =>
            inHall
              ? hallOfFame.remove(title.titleId, achievement.id)
              : hallOfFame.add(title, achievement)
          }
        />
      )}
    </li>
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
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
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
}: {
  title: Title;
  details: GameDetails | undefined;
  achievements: readonly Achievement[] | undefined;
}) {
  const boxArt = art(title.imageUrl, GAME_ART_WIDTH);
  const backdrop = details?.bannerUrl ?? (details ? boxArt : undefined);
  const where = playOn(title);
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
          {title.isMythic && <MythicEmblem />}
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
        {title.generation === "xbox360" && where === "series" && (
          <p class="console-note">
            <Icon name="check" />
            Backward compatible: plays on Xbox Series X|S and Xbox One.
          </p>
        )}
        {where === "xbox360" && (
          <p class="console-note">
            <Icon name="cross" />
            Not backward compatible: you'll need an Xbox 360 to play this.
          </p>
        )}
      </div>
    </section>
  );
}

/** The platform badge, and whether an Xbox 360 game plays on current consoles. */
function Platform({ title }: { title: Title }) {
  const where = playOn(title);
  if (title.generation === "xbox360") {
    return (
      <>
        <span class="badge">Xbox 360</span>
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
  return <span class="badge">{where === "pc" ? "PC" : "Xbox"}</span>;
}

export type Loaded<T> =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; value: T };

export function GamePage({
  title,
  loadAchievements,
  loadKeptUnlocked,
  loadDetails,
  hallOfFame,
  showSecrets = false,
}: {
  title: Title | undefined;
  loadAchievements: (title: Title) => Promise<Achievement[]>;
  /** What's already on this device, to show while arriving at an achievement (see below). */
  loadKeptUnlocked?: (title: Title) => Promise<Achievement[] | undefined>;
  loadDetails: (title: Title) => Promise<GameDetails>;
  hallOfFame: HallOfFameControls;
  showSecrets?: boolean;
}) {
  const [achievements, setAchievements] = useState<Loaded<Achievement[]>>({ kind: "loading" });
  // Arriving at an achievement from a card, the unlocked ones already on this device are
  // shown (and scrolled to) while the full list loads from Xbox. Unlocked ones come first,
  // so the locked ones then join underneath without moving anything above them.
  const [early, setEarly] = useState<Achievement[]>();
  const [details, setDetails] = useState<GameDetails>();
  const [show, setShow] = useState<Show>("all");
  const [sort, setSort] = useState<AchievementSort>("default");
  const target = useTargetAchievement(achievements.kind === "ready" || early !== undefined);

  useEffect(() => {
    if (!title) return;
    let current = true;
    setAchievements({ kind: "loading" });
    setEarly(undefined);
    setDetails(undefined);
    if (target && loadKeptUnlocked) {
      loadKeptUnlocked(title).then(
        (value) => current && value?.some((a) => a.id === target) && setEarly(value),
        () => {}, // just a head start: the full list follows anyway
      );
    }
    loadAchievements(title).then(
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
    loadDetails(title).then((value) => current && setDetails(value));
    return () => {
      current = false;
    };
  }, [title, target, loadAchievements, loadKeptUnlocked, loadDetails]);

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
  const shown = list
    ? sortAchievements(list, sort).filter(
        (a) => show === "all" || (show === "unlocked") === a.isUnlocked,
      )
    : partial
      ? sortForDisplay(partial)
      : [];
  const rows = list ?? partial;
  return (
    <>
      {back}
      <Hero title={title} details={details} achievements={list} />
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
            {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the current app */}
            <div class="segmented" role="group" aria-label="Show">
              {(["all", "unlocked", "locked"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={show === value}
                  disabled={!list}
                  onClick={() => setShow(value)}
                >
                  {value[0]?.toUpperCase() + value.slice(1)}
                </button>
              ))}
            </div>
            <Select>
              <select
                aria-label="Sort achievements"
                disabled={!list}
                value={sort}
                onChange={(event) => setSort(event.currentTarget.value as AchievementSort)}
              >
                <option value="default">Recently unlocked</option>
                <option value="rarest">Rarest first</option>
                <option value="common">Most common first</option>
              </select>
            </Select>
          </div>
          <ul class="achievement-list">
            {shown.map((a) => (
              <AchievementRow
                title={title}
                achievement={a}
                hallOfFame={hallOfFame}
                isTarget={a.id === target}
                showSecrets={showSecrets}
                key={a.id}
              />
            ))}
          </ul>
          {partial && (
            <p class="muted" aria-live="polite">
              Loading the rest of the achievements…
            </p>
          )}
          <BackToTop />
        </>
      )}
    </>
  );
}
