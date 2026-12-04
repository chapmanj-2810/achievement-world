/**
 * The relay: passes the site's requests on to services that don't let other websites read
 * their answers (Xbox's data services only allow xbox.com), and passes the answers back.
 *
 * It keeps nothing: no storage and no logging. Only GET requests to the exact servers listed
 * here go through, with only the request headers each one needs, and only pages on this site
 * can use it from a browser. Its answers are only ever JSON or pictures, and can't run
 * anything on this site (see SAFE_HEADERS).
 *
 * Requests look like /relay/<host>/<path>?<query>, for example
 * /relay/profile.xboxlive.com/users/me/profile/settings?settings=Gamertag
 *
 * Cloudflare Pages runs this for every request under /relay/ (the file name says so).
 */

const PREFIX = "/relay/";
// Xbox's data services the app reads from (profile, games, achievements). Nothing else.
const XBOX_DATA = new Set([
  "profile.xboxlive.com",
  "titlehub.xboxlive.com",
  "achievements.xboxlive.com",
]);
// Public pictures from servers that don't let other websites read them, so the service
// worker can't save them for offline use without the relay. The relay asks for nothing but
// the pictures, and browsers may keep them.
const PICTURES: Record<string, { url: string; path: RegExp }> = {
  // The old Xbox 360 Marketplace still has box art for every 360 game, but only over plain
  // http, which a secure site can't show.
  "download.xbox.com": {
    url: "http://download.xbox.com",
    path: /^\/content\/images\/[\w./-]+\.(jpg|png)$/,
  },
  // Xbox 360 achievement icons.
  "image-ssl.xboxlive.com": {
    url: "https://image-ssl.xboxlive.com",
    path: /^\/global\/t\.[0-9a-f]+\/ach\/0\/[0-9a-f]+$/i,
  },
};
const IMAGE_CACHE = "public, max-age=604800"; // a week
// Public searches for cover art that don't let other websites read their answers. Nothing
// is sent with them; only their JSON answers come back, and browsers may keep those a day.
const PUBLIC_SEARCHES: Record<string, RegExp> = {
  "storeedgefd.dsx.mp.microsoft.com": /^\/v9\.0\/search$/,
  "store.steampowered.com": /^\/api\/(?:storesearch|appdetails)\/?$/,
};
const SEARCH_CACHE = "public, max-age=86400"; // a day
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "authorization",
  "x-xbl-contract-version",
];
// Cloudflare doesn't add the site's security headers (public/_headers) to the relay's
// answers, so it adds its own: browsers mustn't guess a type, and nothing in an answer may
// run, load anything or be framed, even if it were opened as a page.
const SAFE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "Referrer-Policy": "no-referrer",
};

function refuse(status: number, message: string): Response {
  return new Response(message, { status, headers: { "Content-Type": "text/plain" } });
}

export async function relay(request: Request, fetcher: typeof fetch = fetch): Promise<Response> {
  const response = await answer(request, fetcher);
  for (const [name, value] of Object.entries(SAFE_HEADERS)) response.headers.set(name, value);
  return response;
}

async function answer(request: Request, fetcher: typeof fetch): Promise<Response> {
  // Browsers say where a request came from; anything but this site is turned away.
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return refuse(403, "Only this site can use the relay.");
  if (request.method !== "GET") return refuse(405, "Method not allowed.");

  const url = new URL(request.url);
  if (!url.pathname.startsWith(PREFIX)) return refuse(404, "Not found.");
  const rest = url.pathname.slice(PREFIX.length);
  const slash = rest.indexOf("/");
  const host = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "/" : rest.slice(slash);
  const pictures = PICTURES[host];
  if (pictures) return picture(pictures, path, url.search, fetcher);
  const search = PUBLIC_SEARCHES[host];
  if (search) return publicSearch(`${host}${path}`, search.test(path), url.search, fetcher);
  if (!XBOX_DATA.has(host)) return refuse(400, "The relay can't reach that service.");

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = await fetcher(`https://${host}${path}${url.search}`, {
    headers,
    redirect: "manual",
  });

  // Your own data: never kept on the way.
  const returned = new Headers({ "Cache-Control": "no-store" });
  const wait = upstream.headers.get("retry-after");
  if (wait) returned.set("Retry-After", wait);
  // The app only reads the status of a failure, so its body isn't passed on.
  if (!upstream.ok) return new Response(null, { status: upstream.status, headers: returned });
  if (!(upstream.headers.get("content-type") ?? "").includes("json")) {
    return refuse(502, "Xbox didn't answer with data.");
  }
  returned.set("Content-Type", "application/json");
  return new Response(upstream.body, { headers: returned });
}

async function picture(
  pictures: { url: string; path: RegExp },
  path: string,
  query: string,
  fetcher: typeof fetch,
): Promise<Response> {
  if (query || !pictures.path.test(path)) return refuse(400, "The relay can't reach that service.");
  const upstream = await fetcher(`${pictures.url}${path}`, { redirect: "manual" });
  // Only plain pictures: not SVG, which can carry scripts.
  const type = /^image\/(jpeg|png|gif|webp)\b/.exec(upstream.headers.get("content-type") ?? "");
  if (!upstream.ok || !type) return refuse(404, "No such image.");
  return new Response(upstream.body, {
    headers: { "Content-Type": type[0], "Cache-Control": IMAGE_CACHE },
  });
}

async function publicSearch(
  target: string,
  allowed: boolean,
  query: string,
  fetcher: typeof fetch,
): Promise<Response> {
  if (!allowed) return refuse(400, "The relay can't reach that service.");
  const upstream = await fetcher(`https://${target}${query}`, {
    headers: { accept: "application/json" },
    redirect: "manual",
  });
  const headers = new Headers();
  const wait = upstream.headers.get("retry-after");
  if (wait) headers.set("Retry-After", wait);
  if (!upstream.ok) {
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: upstream.status, headers });
  }
  // Only JSON comes back, so nothing else can ever be served from this site.
  if (!(upstream.headers.get("content-type") ?? "").includes("json")) {
    return refuse(502, "That service didn't answer with data.");
  }
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", SEARCH_CACHE);
  return new Response(upstream.body, { headers });
}

export const onRequest = (context: { request: Request }): Promise<Response> =>
  relay(context.request);
