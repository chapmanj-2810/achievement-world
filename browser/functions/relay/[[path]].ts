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
const ALLOWED_HOSTS = [/^[a-z0-9-]+\.xboxlive\.com$/];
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
  if (!ALLOWED_HOSTS.some((allowed) => allowed.test(host))) {
    return refuse(400, "The relay can't reach that service.");
  }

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

export const onRequest = (context: { request: Request }): Promise<Response> =>
  relay(context.request);
