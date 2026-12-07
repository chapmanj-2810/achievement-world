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
// xbox.com's own game search, for finding games to hunt: unlike the Store's, it has console
// versions and older games. It wants a correlation ID (any random one will do) and its
// answers are big (about 300 KB), so the relay passes back only what the app shows.
const XBOX_SEARCH = { host: "emerald.xboxservices.com", path: /^\/xboxcomfd\/search\/games$/ };
const XBOX_SEARCH_FIELDS = 300; // characters: longer than any name or picture address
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
  const target = `https://${host}${path}${url.search}`;
  if (host === XBOX_SEARCH.host) {
    if (!XBOX_SEARCH.path.test(path)) return refuse(400, "The relay can't reach that service.");
    return xboxSearch(target, fetcher);
  }
  const search = PUBLIC_SEARCHES[host];
  if (search?.test(path)) {
    return json(target, { accept: "application/json" }, SEARCH_CACHE, "That service", fetcher);
  }
  if (search || !XBOX_DATA.has(host)) return refuse(400, "The relay can't reach that service.");

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  // Your own data: never kept on the way.
  return json(target, headers, "no-store", "Xbox", fetcher);
}

/** Asks a service for JSON. Only JSON comes back, so nothing else is ever served from this site. */
async function json(
  target: string,
  headers: HeadersInit,
  cache: string, // how long browsers may keep a good answer
  service: string,
  fetcher: typeof fetch,
): Promise<Response> {
  const upstream = await fetcher(target, { headers, redirect: "manual" });
  const returned = new Headers({ "Cache-Control": "no-store" });
  const wait = upstream.headers.get("retry-after");
  if (wait) returned.set("Retry-After", wait);
  // The app only reads the status of a failure, so its body isn't passed on.
  if (!upstream.ok) return new Response(null, { status: upstream.status, headers: returned });
  if (!(upstream.headers.get("content-type") ?? "").includes("json")) {
    return refuse(502, `${service} didn't answer with data.`);
  }
  returned.set("Content-Type", "application/json");
  returned.set("Cache-Control", cache);
  return new Response(upstream.body, { headers: returned });
}

/** A random correlation ID, as xbox.com's search wants: it ties nothing to anyone. */
function correlationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}.0`;
}

/** Asks xbox.com's search, and passes back just each product's ID, name, kind, consoles and picture. */
async function xboxSearch(target: string, fetcher: typeof fetch): Promise<Response> {
  const upstream = await fetcher(target, {
    headers: { accept: "application/json", "ms-cv": correlationId() },
    redirect: "manual",
  });
  const returned = new Headers({ "Cache-Control": "no-store" });
  const wait = upstream.headers.get("retry-after");
  if (wait) returned.set("Retry-After", wait);
  if (!upstream.ok) return new Response(null, { status: upstream.status, headers: returned });
  let body: unknown;
  try {
    body = (upstream.headers.get("content-type") ?? "").includes("json")
      ? await upstream.json()
      : undefined;
  } catch {
    body = undefined;
  }
  if (body === undefined) return refuse(502, "xbox.com didn't answer with data.");
  returned.set("Content-Type", "application/json");
  returned.set("Cache-Control", SEARCH_CACHE);
  return new Response(JSON.stringify({ products: xboxProducts(body) }), { headers: returned });
}

const text = (value: unknown) =>
  typeof value === "string" && value.length <= XBOX_SEARCH_FIELDS ? value : undefined;

interface RawSummary {
  productId?: unknown;
  title?: unknown;
  productKind?: unknown;
  availableOn?: unknown;
  images?: { boxArt?: { url?: unknown }; poster?: { url?: unknown } };
}

/** The products in xbox.com's answer, in its order, with only the fields the app reads. */
export function xboxProducts(body: unknown) {
  const summaries = (body as { productSummaries?: unknown } | null)?.productSummaries;
  if (!Array.isArray(summaries)) return [];
  return (summaries as RawSummary[]).flatMap((p) => {
    const productId = text(p?.productId);
    const title = text(p?.title);
    if (!productId || !title) return [];
    const on = Array.isArray(p.availableOn) ? p.availableOn : [];
    return [
      {
        productId,
        title,
        kind: text(p.productKind),
        availableOn: on.map(text).filter((d): d is string => d !== undefined),
        image: text(p.images?.boxArt?.url) ?? text(p.images?.poster?.url),
      },
    ];
  });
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

export const onRequest = (context: { request: Request }): Promise<Response> =>
  relay(context.request);
