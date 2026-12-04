/**
 * The relay: passes the site's requests on to services that don't let other websites read
 * their answers (Xbox's data services only allow xbox.com), and passes the answers back.
 *
 * It keeps nothing: no storage and no logging. Only the request headers each service needs
 * go through, only the services listed here can be reached, and only pages on this site
 * can use it from a browser.
 *
 * Requests look like /relay/<host>/<path>?<query>, for example
 * /relay/profile.xboxlive.com/users/me/profile/settings?settings=Gamertag
 *
 * Cloudflare Pages runs this for every request under /relay/ (the file name says so).
 */

const PREFIX = "/relay/";
const XBOX_DATA = /^[a-z0-9-]+\.xboxlive\.com$/;
// The old Xbox 360 Marketplace still has box art for every 360 game, but only over plain
// http, which a secure site can't show. These are public pictures, so the relay asks for
// nothing but them, and browsers may keep them.
const MARKETPLACE_IMAGES = {
  host: "download.xbox.com",
  path: /^\/content\/images\/[\w./-]+\.(jpg|png)$/,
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
  "content-type",
  "x-xbl-contract-version",
];
const RETURNED_RESPONSE_HEADERS = ["content-type", "retry-after"];
const METHODS = ["GET", "POST"];

function refuse(status: number, message: string): Response {
  return new Response(message, { status, headers: { "Content-Type": "text/plain" } });
}

export async function relay(request: Request, fetcher: typeof fetch = fetch): Promise<Response> {
  // Browsers say where a request came from; anything but this site is turned away.
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return refuse(403, "Only this site can use the relay.");
  if (!METHODS.includes(request.method)) return refuse(405, "Method not allowed.");

  const url = new URL(request.url);
  if (!url.pathname.startsWith(PREFIX)) return refuse(404, "Not found.");
  const rest = url.pathname.slice(PREFIX.length);
  const slash = rest.indexOf("/");
  const host = slash < 0 ? rest : rest.slice(0, slash);
  const path = slash < 0 ? "/" : rest.slice(slash);
  if (host === MARKETPLACE_IMAGES.host) return marketplaceImage(request, path, fetcher);
  const search = PUBLIC_SEARCHES[host];
  if (search)
    return publicSearch(request, `${host}${path}`, search.test(path), url.search, fetcher);
  if (!XBOX_DATA.test(host)) return refuse(400, "The relay can't reach that service.");

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const upstream = await fetcher(`https://${host}${path}${url.search}`, {
    method: request.method,
    headers,
    body: request.method === "POST" ? await request.arrayBuffer() : null,
    redirect: "manual",
  });

  const returned = new Headers({ "Cache-Control": "no-store" });
  for (const name of RETURNED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) returned.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: returned });
}

async function marketplaceImage(
  request: Request,
  path: string,
  fetcher: typeof fetch,
): Promise<Response> {
  if (request.method !== "GET" || !MARKETPLACE_IMAGES.path.test(path)) {
    return refuse(400, "The relay can't reach that service.");
  }
  const upstream = await fetcher(`http://${MARKETPLACE_IMAGES.host}${path}`, {
    redirect: "manual",
  });
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !type.startsWith("image/")) return refuse(404, "No such image.");
  return new Response(upstream.body, {
    headers: { "Content-Type": type, "Cache-Control": IMAGE_CACHE },
  });
}

async function publicSearch(
  request: Request,
  target: string,
  allowed: boolean,
  query: string,
  fetcher: typeof fetch,
): Promise<Response> {
  if (request.method !== "GET" || !allowed)
    return refuse(400, "The relay can't reach that service.");
  const upstream = await fetcher(`https://${target}${query}`, {
    headers: { accept: "application/json" },
    redirect: "manual",
  });
  const headers = new Headers({ "X-Content-Type-Options": "nosniff" });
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
