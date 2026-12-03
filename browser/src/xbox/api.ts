/** Reading Xbox data. Every request goes through the relay (see functions/relay). */
import type { XboxCredentials } from "../auth/xbox";
import { XboxApiError } from "../errors";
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
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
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
