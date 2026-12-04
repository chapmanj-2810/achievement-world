/** Reading Xbox data. Every request goes through the relay (see functions/relay). */
import type { XboxCredentials } from "../auth/xbox";
import { XboxApiError } from "../errors";
import { connected } from "../network";
import {
  ACHIEVEMENTS_URL,
  type Achievement,
  fromLegacy,
  fromModern,
  LEGACY_CONTRACT,
  MODERN_CONTRACT,
  PAGE_SIZE,
  parseTitleDetails,
  type RawLegacy,
  type RawModern,
  TITLE_ACHIEVEMENTS_URL,
  TITLE_DETAILS_URL,
  type TitleDetails,
} from "./achievements";
import { parseTitleHistory, TITLE_HISTORY_URL, type Title } from "./titles";

const PROFILE_URL = "https://profile.xboxlive.com/users/xuid({xuid})/profile/settings";
const GAMERPIC_SIZE = 128; // px; shown at 32px, so sharp on high-DPI screens too

export interface Profile {
  gamertag: string;
  gamerscore: number;
  gamerpicUrl: string | undefined;
}

/** The relay address for an Xbox URL: https://host/path?q becomes /relay/host/path?q. */
export function relayUrl(url: string): string {
  const target = new URL(url);
  return `/relay/${target.host}${target.pathname}${target.search}`;
}

/**
 * A full-bleed, sized gamerpic URL. Xbox asks for `mode=Padding&background=0xababab`, which
 * shrinks the picture inside a grey border; dropping both fills the frame. The image service
 * also refuses the raw URL until a size is given.
 */
export function gamerpic(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const parsed = new URL(url);
  parsed.searchParams.delete("mode");
  parsed.searchParams.delete("background");
  parsed.searchParams.set("w", String(GAMERPIC_SIZE));
  parsed.searchParams.set("h", String(GAMERPIC_SIZE));
  return parsed.toString();
}

export class XboxApi {
  constructor(
    private readonly credentials: XboxCredentials,
    private readonly fetcher: typeof fetch = connected,
  ) {}

  async profile(): Promise<Profile> {
    const url = PROFILE_URL.replace("{xuid}", this.credentials.xuid);
    const body = (await this.get(`${url}?settings=Gamertag,Gamerscore,GameDisplayPicRaw`, "3")) as {
      profileUsers: { settings: { id: string; value: string }[] }[];
    };
    const settings = new Map(body.profileUsers[0]?.settings.map((s) => [s.id, s.value]));
    return {
      gamertag: settings.get("Gamertag") || this.credentials.gamertag || "",
      gamerscore: Number(settings.get("Gamerscore") ?? 0),
      gamerpicUrl: gamerpic(settings.get("GameDisplayPicRaw")),
    };
  }

  /** Your games, most recently played first. */
  async titleHistory(): Promise<Title[]> {
    return parseTitleHistory(
      await this.get(TITLE_HISTORY_URL.replace("{xuid}", this.credentials.xuid), "2"),
    );
  }

  /** Every achievement in a game, in the game's own order. */
  async achievements(title: Pick<Title, "titleId" | "generation">): Promise<Achievement[]> {
    if (title.generation === "modern") {
      const raw = await this.paged(ACHIEVEMENTS_URL, title.titleId, MODERN_CONTRACT);
      return (raw as RawModern[]).map(fromModern);
    }
    // Xbox 360: /titleachievements lists every achievement but never marks any unlocked;
    // /achievements lists only the ones you've unlocked (with when).
    const [all, unlocked] = await Promise.all([
      this.paged(TITLE_ACHIEVEMENTS_URL, title.titleId, LEGACY_CONTRACT),
      this.paged(ACHIEVEMENTS_URL, title.titleId, LEGACY_CONTRACT),
    ]);
    const byId = new Map((unlocked as RawLegacy[]).map((a) => [a.id, a]));
    return (all as RawLegacy[]).map((a) => fromLegacy(a, byId.get(a.id)));
  }

  /** Only the achievements you've unlocked: one request, however big the game. */
  async unlockedAchievements(title: Pick<Title, "titleId" | "generation">): Promise<Achievement[]> {
    if (title.generation === "modern") {
      const raw = await this.paged(ACHIEVEMENTS_URL, title.titleId, MODERN_CONTRACT, true);
      return (raw as RawModern[]).map(fromModern);
    }
    // The Xbox 360 /achievements list only ever has the ones you've unlocked.
    const raw = (await this.paged(ACHIEVEMENTS_URL, title.titleId, LEGACY_CONTRACT)) as RawLegacy[];
    return raw.map((a) => fromLegacy(a, a));
  }

  /** A game's store description and first screenshot. */
  async titleDetails(titleId: string): Promise<TitleDetails> {
    const url = TITLE_DETAILS_URL.replace("{xuid}", this.credentials.xuid).replace(
      "{titleId}",
      titleId,
    );
    return parseTitleDetails(await this.get(url, "2"));
  }

  /** Every page of a list of achievements. */
  private async paged(
    template: string,
    titleId: string,
    contract: string,
    unlockedOnly = false,
  ): Promise<unknown[]> {
    const items: unknown[] = [];
    const params = new URLSearchParams({ titleId, maxItems: String(PAGE_SIZE) });
    if (unlockedOnly) params.set("unlockedOnly", "true");
    for (;;) {
      const url = `${template.replace("{xuid}", this.credentials.xuid)}?${params}`;
      const body = (await this.get(url, contract)) as {
        achievements?: unknown[];
        pagingInfo?: { continuationToken?: string | null } | null;
      };
      items.push(...(body.achievements ?? []));
      const token = body.pagingInfo?.continuationToken;
      if (!token) return items;
      params.set("continuationToken", token);
    }
  }

  private async get(url: string, contract: string): Promise<unknown> {
    const response = await this.fetcher(relayUrl(url), {
      headers: {
        Authorization: this.credentials.authorization,
        "x-xbl-contract-version": contract,
        "Accept-Language": "en-GB",
      },
    });
    if (!response.ok) throw new XboxApiError(url, response.status);
    return response.json();
  }
}
