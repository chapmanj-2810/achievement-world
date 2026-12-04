/** The start page: every game you've played, with search, filters and sorting. */
import {
  countText,
  FILTER_OPTIONS,
  type GameFilters,
  type GameStatus,
  SORT_OPTIONS,
  type SortKey,
  STATUS_OPTIONS,
  showGames,
} from "../games";
import { art, isCompleted, TILE_ART_WIDTH, type Title } from "../xbox/titles";
import {
  Completed,
  formatMonth,
  Gamerscore,
  Icon,
  Meter,
  MythicEmblem,
  PlatformBadge,
  Select,
} from "./components";

type FilterKey = keyof typeof FILTER_OPTIONS;

/**
 * A dropdown of checkboxes. The button says what's ticked: "All platforms", "Xbox 360" or
 * "2 platforms". Nothing ticked means no filter.
 */
function FilterDropdown({
  label,
  allText,
  noun,
  options,
  ticked,
  onChange,
}: {
  label: string;
  allText: string;
  noun: string;
  options: readonly (readonly [string, string])[];
  ticked: readonly string[];
  onChange: (ticked: string[]) => void;
}) {
  const summary =
    ticked.length === 0 || ticked.length === options.length
      ? allText
      : ticked.length === 1
        ? options.find(([value]) => value === ticked[0])?.[1]
        : `${ticked.length} ${noun}`;
  const toggle = (value: string, on: boolean) =>
    onChange(options.map(([v]) => v).filter((v) => (v === value ? on : ticked.includes(v))));
  return (
    <details class="menu dropdown" data-menu>
      <summary class="dropdown-button">
        <span class="visually-hidden">{label}: </span>
        <span>{summary}</span>
      </summary>
      <fieldset class="menu-items dropdown-items">
        <legend class="visually-hidden">{label}</legend>
        {options.map(([value, text]) => (
          <label class="menu-item dropdown-option" key={value}>
            <input
              type="checkbox"
              value={value}
              checked={ticked.includes(value)}
              onChange={(event) => toggle(value, event.currentTarget.checked)}
            />
            {text}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

export function GameCard({ title }: { title: Title }) {
  const done = isCompleted(title);
  const image = art(title.imageUrl, TILE_ART_WIDTH);
  return (
    <li class={`game-card${title.isMythic ? " is-mythic" : ""}`}>
      <a href={`/games/${title.titleId}`}>
        <div class="art">
          {image ? (
            <img class="art-image" src={image} alt="" loading="lazy" />
          ) : (
            <div class="art-placeholder" aria-hidden="true">
              <Icon name="gamepad" />
            </div>
          )}
          {title.isMythic && <MythicEmblem />}
        </div>
        {/* Each part has its own row, shared with the tiles beside it (see styles.css), so
            the same thing is always in the same place. Mythic shows on the art, and
            console support on the game page, to keep tiles short. */}
        <div class="game-card-body">
          <h3 title={title.name}>{title.name}</h3>
          <div class="game-card-meta">
            <PlatformBadge title={title} />
            {title.lastPlayed && <span class="muted">Played {formatMonth(title.lastPlayed)}</span>}
          </div>
          <Meter percent={done ? 100 : title.progressPercentage} label={`${title.name} progress`} />
          <p class="figures">
            <Gamerscore
              value={title.currentGamerscore}
              total={title.totalGamerscore}
              className="gs muted"
            />{" "}
            {done ? <Completed /> : <span>{Math.round(title.progressPercentage)}%</span>}
          </p>
        </div>
      </a>
    </li>
  );
}

export function GamesPage({
  titles,
  filters,
  onFilters,
}: {
  titles: readonly Title[];
  filters: GameFilters;
  onFilters: (filters: GameFilters) => void;
}) {
  const shown = showGames(titles, filters);
  const set = <K extends keyof GameFilters>(key: K, value: GameFilters[K]) =>
    onFilters({ ...filters, [key]: value });
  const dropdown = (key: FilterKey, label: string, allText: string, noun: string) => (
    <FilterDropdown
      label={label}
      allText={allText}
      noun={noun}
      options={FILTER_OPTIONS[key]}
      ticked={filters[key]}
      onChange={(ticked) => set(key, ticked as never)}
    />
  );

  return (
    <section aria-labelledby="games-heading">
      <div class="section-head">
        <h1 id="games-heading">Your games</h1>
        <p class="muted" aria-live="polite">
          {titles.length ? countText(shown.length, titles.length) : ""}
        </p>
      </div>
      <div class="filters">
        <input
          type="search"
          placeholder="Search games"
          aria-label="Search games"
          value={filters.search}
          onInput={(event) => set("search", event.currentTarget.value)}
        />
        {dropdown("generation", "Platform", "All platforms", "platforms")}
        {dropdown("playOn", "Plays on", "Any console", "consoles")}
        <Select>
          <select
            aria-label="Status"
            value={filters.status}
            onChange={(event) => set("status", event.currentTarget.value as GameStatus)}
          >
            {STATUS_OPTIONS.map(([value, text]) => (
              <option value={value} key={value}>
                {text}
              </option>
            ))}
          </select>
        </Select>
        <Select>
          <select
            aria-label="Sort by"
            value={filters.sort}
            onChange={(event) => set("sort", event.currentTarget.value as SortKey)}
          >
            {SORT_OPTIONS.map(([value, text]) => (
              <option value={value} key={value}>
                {text}
              </option>
            ))}
          </select>
        </Select>
      </div>

      {titles.length === 0 ? (
        <p class="empty">No games in your history yet.</p>
      ) : shown.length === 0 ? (
        <p class="empty">No games match your filters.</p>
      ) : (
        <ul class="game-grid">
          {shown.map((title) => (
            <GameCard title={title} key={title.titleId} />
          ))}
        </ul>
      )}
    </section>
  );
}
