/** Searching, filtering and sorting the games page. */
import { type Generation, isCompleted, type PlayOn, playOn, type Title } from "./xbox/titles";

/** One status at a time: Mythic, completed (every point earned), or either. */
export type GameStatus = "any" | "mythic" | "completed";
export type SortKey = "recent" | "progress" | "gamerscore" | "name";

/**
 * What the games page is showing. In each list, any ticked value matches; nothing ticked (or
 * everything) means no filter. The status is a single choice.
 */
export interface GameFilters {
  search: string;
  generation: Generation[];
  playOn: PlayOn[];
  status: GameStatus;
  sort: SortKey;
}

export const NO_FILTERS: GameFilters = {
  search: "",
  generation: [],
  playOn: [],
  status: "any",
  sort: "recent",
};

/** The choices in each filter dropdown, in the order shown. */
export const FILTER_OPTIONS = {
  generation: [
    ["modern", "Xbox"],
    ["xbox360", "Xbox 360"],
  ],
  playOn: [
    ["series", "Plays on Series X|S"],
    ["xbox360", "Needs Xbox 360"],
    ["pc", "PC / mobile only"],
  ],
} as const satisfies Record<string, readonly (readonly [string, string])[]>;

export const STATUS_OPTIONS: readonly (readonly [GameStatus, string])[] = [
  ["any", "Any status"],
  ["mythic", "Mythic"],
  ["completed", "Completed"],
];

export const SORT_OPTIONS: readonly (readonly [SortKey, string])[] = [
  ["recent", "Recently played"],
  ["progress", "Closest to complete"],
  ["gamerscore", "Most gamerscore"],
  ["name", "Name"],
];

function allows<T>(ticked: readonly T[], everything: number, value: T): boolean {
  return ticked.length === 0 || ticked.length === everything || ticked.includes(value);
}

const byName = (a: Title, b: Title) => a.name.localeCompare(b.name, "en-GB");

const COMPARE: Record<SortKey, ((a: Title, b: Title) => number) | null> = {
  recent: null, // Xbox's own order
  // Unfinished games nearest to 100% first; completed games sink to the bottom.
  progress: (a, b) =>
    Number(isCompleted(a)) - Number(isCompleted(b)) ||
    b.progressPercentage - a.progressPercentage ||
    byName(a, b),
  gamerscore: (a, b) => b.currentGamerscore - a.currentGamerscore || byName(a, b),
  name: byName,
};

/** The games to show, in order. `titles` is in Xbox's order: most recently played first. */
export function showGames(titles: readonly Title[], filters: GameFilters): Title[] {
  const search = filters.search.trim().toLocaleLowerCase("en-GB");
  const shown = titles.filter(
    (t) =>
      t.name.toLocaleLowerCase("en-GB").includes(search) &&
      allows(filters.generation, FILTER_OPTIONS.generation.length, t.generation) &&
      allows(filters.playOn, FILTER_OPTIONS.playOn.length, playOn(t)) &&
      (filters.status === "any" || (filters.status === "mythic" ? t.isMythic : isCompleted(t))),
  );
  const compare = COMPARE[filters.sort];
  return compare ? shown.sort(compare) : shown;
}

/** "92 games", or "Showing 12 of 92 games". */
export function countText(shown: number, total: number): string {
  return shown === total ? `${total} games` : `Showing ${shown} of ${total} games`;
}
