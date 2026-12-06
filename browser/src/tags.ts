/**
 * Your own tags on achievements: ones that need online multiplayer (whose servers may have
 * shut down), need friends on the same console, can be missed for good, or need DLC. Xbox doesn't say,
 * so you mark them. They're facts about games rather than about an account, so they're kept
 * for this device (whoever signs in), stay when you sign out, and go in your backups.
 */
import type { Store } from "./storage";

export const TAGS = ["multiplayer", "coop", "missable", "dlc"] as const;
export type Tag = (typeof TAGS)[number];

export const TAG_LABELS: Record<Tag, string> = {
  multiplayer: "Multiplayer",
  coop: "Offline Co-op",
  missable: "Missable",
  dlc: "DLC",
};

/** What each tag means, for its button's tooltip. */
/**
 * What a game's achievements can be filtered by: the tags you can hide them by (Missable is
 * for planning, not for hiding), and Single player, the ones tagged neither Multiplayer nor
 * Offline Co-op. Single player isn't a tag itself: untagged achievements count as single player.
 */
export const TAG_FILTERS = ["single", "multiplayer", "coop", "dlc"] as const;
export type TagFilter = (typeof TAG_FILTERS)[number];

export const TAG_FILTER_LABELS: Record<TagFilter, string> = {
  single: "Single player",
  multiplayer: TAG_LABELS.multiplayer,
  coop: TAG_LABELS.coop,
  dlc: TAG_LABELS.dlc,
};

/** Shown unless it has a tag you've chosen to hide, or is single player and you've hidden that. */
export function matchesTagFilter(tags: readonly Tag[], hidden: readonly TagFilter[]): boolean {
  const single = !tags.includes("multiplayer") && !tags.includes("coop");
  return (
    !tags.some((tag) => (hidden as readonly string[]).includes(tag)) &&
    !(single && hidden.includes("single"))
  );
}

export const TAG_MEANINGS: Record<Tag, string> = {
  multiplayer: "Needs online play",
  coop: "Needs other people playing with you, offline",
  missable: "Can be missed for good in a playthrough",
  dlc: "Needs downloadable content",
};

/** Game ID, then achievement ID, then its tags (in TAGS order). */
export type Tags = Record<string, Record<string, Tag[]>>;

export const TAGS_KEY = "achievement-tags";

const isTag = (value: unknown): value is Tag => TAGS.includes(value as Tag);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Xbox IDs are short; names like "__proto__" (from a doctored file) would reach JavaScript's
 * own workings rather than an ID's tags. */
const isId = (key: string) =>
  key.length > 0 && key.length <= 64 && !["__proto__", "constructor", "prototype"].includes(key);

/** In TAGS order, each once. */
const ordered = (tags: Iterable<Tag>): Tag[] => {
  const set = new Set(tags);
  return TAGS.filter((tag) => set.has(tag));
};

/**
 * Only known tags, so an old or mangled copy (or a backup file) can't break the app.
 * Achievements and games left with no tags are dropped.
 */
export function cleanTags(value: unknown): Tags {
  const clean: Tags = {};
  if (!isRecord(value)) return clean;
  for (const [titleId, achievements] of Object.entries(value)) {
    if (!isId(titleId) || !isRecord(achievements)) continue;
    for (const [achievementId, tags] of Object.entries(achievements)) {
      if (!isId(achievementId)) continue;
      const kept = Array.isArray(tags) ? ordered(tags.filter(isTag)) : [];
      if (kept.length === 0) continue;
      clean[titleId] ??= {};
      (clean[titleId] as Record<string, Tag[]>)[achievementId] = kept;
    }
  }
  return clean;
}

export function tagsOf(tags: Tags, titleId: string, achievementId: string): Tag[] {
  return tags[titleId]?.[achievementId] ?? [];
}

/** A copy with a tag switched on or off. */
export function withTag(
  tags: Tags,
  titleId: string,
  achievementId: string,
  tag: Tag,
  on: boolean,
): Tags {
  const current = tagsOf(tags, titleId, achievementId).filter((t) => t !== tag);
  const updated = ordered(on ? [...current, tag] : current);
  const game = { ...tags[titleId] };
  if (updated.length) game[achievementId] = updated;
  else delete game[achievementId];
  const result = { ...tags };
  if (Object.keys(game).length) result[titleId] = game;
  else delete result[titleId];
  return result;
}

/** How many achievements have at least one tag. */
export function countTagged(tags: Tags): number {
  return Object.values(tags).reduce((sum, game) => sum + Object.keys(game).length, 0);
}

/**
 * Adds tags from a backup to yours: nothing is taken away. `added` counts achievements
 * that gained a tag.
 */
export function mergeTags(mine: Tags, from: Tags): { tags: Tags; added: number } {
  let tags = mine;
  let added = 0;
  for (const [titleId, achievements] of Object.entries(cleanTags(from))) {
    for (const [achievementId, theirs] of Object.entries(achievements)) {
      const before = tagsOf(tags, titleId, achievementId);
      const missing = theirs.filter((tag) => !before.includes(tag));
      if (missing.length === 0) continue;
      for (const tag of missing) tags = withTag(tags, titleId, achievementId, tag, true);
      added++;
    }
  }
  return { tags, added };
}

export async function loadTags(store: Store): Promise<Tags> {
  return cleanTags(await store.get<unknown>(TAGS_KEY));
}

export async function saveTags(store: Store, tags: Tags): Promise<Tags> {
  const clean = cleanTags(tags);
  await store.set(TAGS_KEY, clean);
  return clean;
}
