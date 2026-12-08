/** Small pieces shared by the app's pages. */
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GameAchievement } from "../profile";
import { TAG_LABELS, TAG_MEANINGS, TAGS, type Tag } from "../tags";
import { formatPercent, RARITY_LABELS, type Rarity, rarity } from "../xbox/achievements";
import { playOn, type Title } from "../xbox/titles";
import mythicStar from "./mythic.svg";
import mythicLaurels from "./mythic-laurels.svg";

const numbers = new Intl.NumberFormat("en-GB");
const dates = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});
const months = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
});

export const formatNumber = (n: number) => numbers.format(n);
/** "03 Dec 2026". */
export const formatDate = (iso: string) => dates.format(new Date(iso));
/** "Dec 2026": short enough for a game tile. */
export const formatMonth = (iso: string) => months.format(new Date(iso));

/** A line icon from icons.svg. Decorative unless given a label for screen readers. */
export function Icon({
  name,
  label,
  className = "",
}: {
  name: string;
  label?: string;
  className?: string;
}) {
  const use = <use href={`#icon-${name}`} />;
  const classes = `icon ${className}`.trim();
  return label ? (
    <svg class={classes} role="img" aria-label={label} focusable="false">
      <title>{label}</title>
      {use}
    </svg>
  ) : (
    <svg class={classes} aria-hidden="true" focusable="false">
      {use}
    </svg>
  );
}

/** How to scroll: smoothly, unless you've asked your device for less motion. */
export const scrolling = (): ScrollBehavior =>
  matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

/** Whether a media query matches now, kept up to date as the window changes. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** An achievement's picture (or a game's, in the picker), or a stand-in if it has none. */
export function AchievementIcon({
  url,
  lazy = true,
  fallback = "trophy",
}: {
  url: string | undefined;
  lazy?: boolean;
  fallback?: string;
}) {
  return url ? (
    <img src={url} alt="" {...(lazy ? { loading: "lazy" as const } : {})} />
  ) : (
    <div class="icon-placeholder" aria-hidden="true">
      <Icon name={fallback} />
    </div>
  );
}

/** The gamerscore symbol and a figure, e.g. "[G] 520 / 1,000". */
export function Gamerscore({
  value,
  total,
  className = "gs",
}: {
  value: number;
  total?: number;
  className?: string;
}) {
  return (
    <span class={className}>
      <Icon name="gamerscore" label="Gamerscore" className="icon-gs" />
      {formatNumber(value)}
      {total ? ` / ${formatNumber(total)}` : ""}
    </span>
  );
}

export function Meter({ percent, label }: { percent: number; label: string }) {
  return (
    <progress class="meter" max={100} value={percent} aria-label={label}>
      {Math.round(percent)}%
    </progress>
  );
}

/** The platform badge: Xbox 360, PC or Xbox. */
export function PlatformBadge({ title }: { title: Title }) {
  const text = title.generation === "xbox360" ? "Xbox 360" : playOn(title) === "pc" ? "PC" : "Xbox";
  return <span class="badge">{text}</span>;
}

export function Completed() {
  return (
    <span class="completed">
      <Icon name="check" />
      Completed
    </span>
  );
}

/** Our own Mythic emblem: a faceted star, in the spirit of Xbox's Mythic styling. */
export function MythicEmblem({ className = "mythic-emblem" }: { className?: string }) {
  return <img class={className} src={mythicStar} alt="Mythic" width={64} height={64} />;
}

/** On a Mythic game's cover: laurels round the bottom corners, and the star between them. */
export function MythicFrame() {
  return (
    <>
      <img class="mythic-laurels" src={mythicLaurels} alt="" />
      <MythicEmblem />
    </>
  );
}

/** Choices as [value, what it says] pairs, for Select and Segmented. */
type Options<T extends string> = readonly (readonly [T, string])[];

interface Choice<T extends string> {
  label: string;
  value: T;
  options: Options<T>;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}

/** A native select with our own chevron, set in from the border. */
export function Select<T extends string>(props: Choice<T>) {
  const { label, value, options, onChange, disabled, className } = props;
  return (
    <span class="select">
      <select
        class={className}
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value as T)}
      >
        {options.map(([option, text]) => (
          <option value={option} key={option}>
            {text}
          </option>
        ))}
      </select>
    </span>
  );
}

/** A row of buttons where one is pressed: the same choice as a Select, all on show. */
export function Segmented<T extends string>(props: Choice<T>) {
  const { label, value, options, onChange, disabled, className } = props;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the current app
    <div class={`segmented${className ? ` ${className}` : ""}`} role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          type="button"
          key={option}
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onChange(option)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Rare (diamond) and Ultra rare (gem with sparkles) badges; nothing for common ones. */
export function RarityBadge({ rarity: level }: { rarity: Rarity | undefined }) {
  if (level === "ultra-rare" || level === "rare") {
    return (
      <span class={`badge badge-rarity badge-${level}`}>
        <Icon name={level === "rare" ? "diamond" : "ultra-rare"} />
        {RARITY_LABELS[level]}
      </span>
    );
  }
  return null;
}

/** Where an achievement lives: its game's page, scrolled to (and highlighting) its row. */
export const achievementHref = (titleId: string, achievementId: string) =>
  `/games/${titleId}#achievement-${achievementId}`;

/**
 * An achievement card, as in "Your rarest achievements" and the hall of fame. `when` shows
 * when you unlocked it instead of how many gamers have, as in "Recent unlocks".
 */
export function AchievementCard({
  entry,
  when = false,
}: {
  entry: GameAchievement;
  when?: boolean;
}) {
  const a = entry.achievement;
  return (
    <a class="ach-card-link" href={achievementHref(entry.titleId, a.id)}>
      <div class="ach-card-side">
        <AchievementIcon url={a.iconUrl} />
        <Gamerscore value={a.gamerscore} />
      </div>
      <div class="ach-card-text">
        <h3 class="ach-card-name" title={a.name}>
          {a.name}
        </h3>
        <p class="muted ach-card-game">{entry.titleName}</p>
        {when
          ? a.unlockedAt && <p class="muted">Unlocked {formatDate(a.unlockedAt)}</p>
          : a.unlockedByPercent !== undefined && (
              <p>
                <strong>{formatPercent(a.unlockedByPercent)}</strong>{" "}
                <span class="muted">of gamers unlocked this</span>
              </p>
            )}
        {/* Last, so the lines above sit in the same places on every card. */}
        <RarityBadge rarity={rarity(a)} />
      </div>
    </a>
  );
}

/** Marks an achievement that's in your hall of fame. */
export function HallOfFameBadge() {
  return (
    <span class="badge badge-hall-of-fame">
      <Icon name="laurel" />
      Hall of fame
    </span>
  );
}

/**
 * The add / remove button, in a menu or the picker. `short` shows just "Add" (the picker's
 * title already says what to), though screen readers still hear the whole thing.
 */
export function HallOfFameButton({
  inHall,
  onToggle,
  className = "menu-item",
  short = false,
}: {
  inHall: boolean;
  onToggle: () => Promise<void>;
  className?: string;
  short?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      class={className}
      disabled={busy}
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
        <Icon name={inHall ? "cross" : "laurel"} />
        {inHall ? (
          "Remove from hall of fame"
        ) : short ? (
          <>
            Add<span class="visually-hidden"> to hall of fame</span>
          </>
        ) : (
          "Add to hall of fame"
        )}
      </span>
    </button>
  );
}

/** A small icon button in a menu row (see MenuRow). It closes the menu once done. */
export function MenuIconAction({
  icon,
  label,
  disabled = false,
  onClick,
}: {
  icon: string;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      class="menu-icon-item"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(event) => {
        const menu = event.currentTarget.closest<HTMLDetailsElement>("[data-menu]");
        if (menu) menu.open = false;
        onClick();
      }}
    >
      <Icon name={icon} />
    </button>
  );
}

/** A line in a menu with a label and small icon buttons, e.g. "Move  ‹ ›". The buttons
 * carry the whole label ("Move left"), so the line's own is just for the eye. */
export function MenuRow({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="menu-row">
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}

/**
 * The three-dots menu on an achievement. `children` are more items, above the hall of fame
 * add / remove (left out without `onToggle`: only unlocked achievements can go in).
 */
export function AchievementMenu({
  name,
  inHall = false,
  onToggle,
  children,
}: {
  name: string;
  inHall?: boolean;
  onToggle?: (() => Promise<void>) | undefined;
  children?: ComponentChildren;
}) {
  return (
    <details class="menu" data-menu>
      <summary class="menu-button" aria-label={`More options for ${name}`} title="More options">
        <Icon name="more" />
      </summary>
      <div class="menu-items">
        {children}
        {onToggle && <HallOfFameButton inHall={inHall} onToggle={onToggle} />}
      </div>
    </details>
  );
}

type CheckOptions<T> = readonly (readonly [T, string])[];

/**
 * A dropdown of checkboxes: the button says `summary`; `onChange` gets what's ticked, in the
 * options' order. `heading`, if given, is shown above the options, as a reminder of what a
 * tick means. Or the options come in `groups`, each under its own heading, and each keeping
 * at least one tick (its last can't be unticked).
 */
export function CheckDropdown<T extends string>({
  label,
  summary,
  heading,
  options,
  groups,
  ticked,
  onChange,
}: {
  label: string;
  summary: string;
  ticked: readonly T[];
  onChange: (ticked: T[]) => void;
} & (
  | { heading?: string; options: CheckOptions<T>; groups?: never }
  | {
      groups: readonly { heading: string; options: CheckOptions<T> }[];
      heading?: never;
      options?: never;
    }
)) {
  const all = groups ? groups.flatMap((group) => group.options) : options;
  const toggle = (value: T, on: boolean) =>
    onChange(all.map(([v]) => v).filter((v) => (v === value ? on : ticked.includes(v))));
  const box = ([value, text]: readonly [T, string], locked = false) => (
    <label class="menu-item dropdown-option" key={value}>
      <input
        type="checkbox"
        value={value}
        checked={ticked.includes(value)}
        disabled={locked}
        onChange={(event) => toggle(value, event.currentTarget.checked)}
      />
      {text}
    </label>
  );
  return (
    <details class="menu dropdown" data-menu>
      <summary class="dropdown-button">
        <span class="visually-hidden">{label}: </span>
        <span>{summary}</span>
      </summary>
      <fieldset class="menu-items dropdown-items">
        <legend class={heading ? "dropdown-heading" : "visually-hidden"}>{heading ?? label}</legend>
        {groups
          ? groups.map((group) => {
              const on = group.options.filter(([value]) => ticked.includes(value));
              return (
                <fieldset class="dropdown-group" key={group.heading}>
                  <legend class="dropdown-heading">{group.heading}</legend>
                  {group.options.map((option) =>
                    box(option, on.length === 1 && on[0]?.[0] === option[0]),
                  )}
                </fieldset>
              );
            })
          : options.map((option) => box(option))}
      </fieldset>
    </details>
  );
}

/** Your tags on an achievement, as ticks in its menu. They stay open, to tick more than one. */
export function TagChoices({
  tags,
  onToggle,
}: {
  tags: readonly Tag[];
  onToggle: (tag: Tag, on: boolean) => void;
}) {
  return (
    <fieldset class="menu-tags">
      <legend>Tags</legend>
      {TAGS.map((tag) => (
        <label class="menu-item menu-check" title={TAG_MEANINGS[tag]} key={tag}>
          <input
            type="checkbox"
            checked={tags.includes(tag)}
            onChange={(event) => onToggle(tag, event.currentTarget.checked)}
          />
          {TAG_LABELS[tag]}
        </label>
      ))}
    </fieldset>
  );
}

/** Your tags on an achievement, as badges. */
export function TagBadges({ tags }: { tags: readonly Tag[] }) {
  if (tags.length === 0) return null;
  return (
    <p class="tags">
      <span class="visually-hidden">Your tags: </span>
      {tags.map((tag) => (
        <span class={`badge badge-tag badge-tag-${tag}`} title={TAG_MEANINGS[tag]} key={tag}>
          {TAG_LABELS[tag]}
        </span>
      ))}
    </p>
  );
}

/**
 * A section with one scrollable row of cards. Its arrows page through the row, show only
 * when it overflows, and switch off at either end.
 */
export function CarouselSection({
  id,
  className,
  heading,
  label,
  busy = false,
  items,
  children,
}: {
  id: string;
  className: string;
  heading: ComponentChildren;
  label: string; // "rare achievements": the arrows say "More rare achievements"
  busy?: boolean; // being changed, e.g. saving a new order
  items: ComponentChildren[] | undefined; // the cards; undefined shows `children` instead
  children?: ComponentChildren;
}) {
  const row = useRef<HTMLOListElement>(null);
  const [ends, setEnds] = useState({
    overflows: false,
    atStart: true,
    atEnd: true,
  });
  const update = useCallback(() => {
    const list = row.current;
    const max = list ? list.scrollWidth - list.clientWidth : 0;
    setEnds({
      overflows: max > 1,
      atStart: !list || list.scrollLeft <= 1,
      atEnd: !list || list.scrollLeft >= max - 1,
    });
  }, []);
  useLayoutEffect(() => {
    update();
    const list = row.current;
    if (!list) return;
    const observer = new ResizeObserver(update);
    observer.observe(list);
    return () => observer.disconnect();
  }, [update, items?.length]); // and again when the cards change
  const page = (direction: number) => {
    const list = row.current;
    if (!list) return;
    list.scrollBy({
      left: direction * list.clientWidth,
      behavior: scrolling(),
    });
  };
  return (
    <section class={className} aria-labelledby={`${id}-heading`} aria-busy={busy || undefined}>
      <div class="section-head">
        <h2 id={`${id}-heading`}>{heading}</h2>
        <div class="carousel-controls" hidden={!ends.overflows}>
          <button
            type="button"
            class="button-quiet carousel-arrow"
            aria-label={`Previous ${label}`}
            disabled={ends.atStart}
            onClick={() => page(-1)}
          >
            <Icon name="chevron-left" />
          </button>
          <button
            type="button"
            class="button-quiet carousel-arrow"
            aria-label={`More ${label}`}
            disabled={ends.atEnd}
            onClick={() => page(1)}
          >
            <Icon name="chevron-right" />
          </button>
        </div>
      </div>
      {items ? (
        <ol class="carousel" ref={row} onScroll={update}>
          {items}
        </ol>
      ) : (
        children
      )}
    </section>
  );
}
