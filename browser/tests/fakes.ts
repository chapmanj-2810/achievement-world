import { vi } from "vitest";

export type Route = (request: Request) => Response | Promise<Response>;

/** A stand-in for fetch: each URL prefix answers with its own handler; unknown URLs fail. */
export function fakeFetch(routes: Record<string, Route>) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(
      new URL(String(input), "https://achievement-world.pages.dev"),
      init,
    );
    const match = Object.keys(routes)
      .filter((prefix) => request.url.startsWith(prefix))
      .sort((a, b) => b.length - a.length)[0];
    if (!match) throw new Error(`Unexpected request: ${request.url}`);
    return (routes[match] as Route)(request);
  });
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A fake sessionStorage. */
export function fakeSessionStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

export const TOKEN_URL = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
export const USER_AUTH_URL = "https://user.auth.xboxlive.com/user/authenticate";
export const XSTS_URL = "https://xsts.auth.xboxlive.com/xsts/authorize";
export const SITE = "https://achievement-world.pages.dev";

export function tokenResponse(n = 1): Response {
  return json({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600 });
}

export function xstsResponse(notAfter = "2026-12-04T10:00:00Z"): Response {
  return json({
    Token: "xsts-token",
    NotAfter: notAfter,
    DisplayClaims: { xui: [{ uhs: "hash", xid: "2535", gtg: "Tester" }] },
  });
}

export const PROFILE = {
  profileUsers: [
    {
      settings: [
        { id: "Gamertag", value: "Tester" },
        { id: "Gamerscore", value: "65945" },
        {
          id: "GameDisplayPicRaw",
          value:
            "https://images-eds-ssl.xboxlive.com/image?url=abc&mode=Padding&background=0xababab",
        },
      ],
    },
  ],
};
