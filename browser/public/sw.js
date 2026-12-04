/*
 * Achievement World's service worker: it keeps the app's own files and the pictures you've
 * seen, so the app opens quickly, and offline. Your games and achievements are kept by the
 * app itself (in IndexedDB), not here. Plain JavaScript, served as it is.
 *
 * - Pages: from the network, so a new version shows straight away; the saved copy if the
 *   network is slow or there's none.
 * - Scripts (their names change with every version) and fonts: saved copy first.
 * - Pictures: saved copy first, up to MAX_PICTURES of them.
 * - Xbox, Microsoft and the relay: never touched.
 */
const SHELL = "shell";
const PICTURES = "pictures"; // forgotten when you sign out (see App.tsx)
const MAX_PICTURES = 2000; // about 60 MB at the usual 30 KB each
const SLOW_NETWORK_MS = 4000;
const FILES = [
  "/styles.css",
  "/icons.svg",
  "/favicon.svg",
  "/mythic.svg",
  "/chevron-down.svg",
  "/fonts/manrope-latin.woff2",
  "/fonts/space-grotesk-latin.woff2",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await Promise.all(FILES.map((file) => shell.add(file).catch(() => {})));
      const page = await fetch("/");
      if (page.ok) {
        await shell.put("/", page.clone());
        await keepScripts(page);
      }
    })(),
  );
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (request.destination === "image") return event.respondWith(picture(request));
  if (url.origin !== location.origin || url.pathname.startsWith("/relay/")) return;
  if (request.mode === "navigate") {
    // Every page of the app is the same page, so one saved copy serves them all.
    return event.respondWith(
      networkFirst(request, "/", (page) => event.waitUntil(keepScripts(page))),
    );
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/fonts/"))
    return event.respondWith(savedFirst(request));
  event.respondWith(networkFirst(request, request));
});

/** From the network, saved for next time; the saved copy if there's no network or it's slow. */
async function networkFirst(request, key, onFresh) {
  const shell = await caches.open(SHELL);
  const network = fetch(request).then(async (response) => {
    if (response.ok && response.type === "basic") {
      await shell.put(key, response.clone());
      onFresh?.(response.clone());
    }
    return response;
  });
  network.catch(() => {}); // handled below
  const slow = new Promise((resolve) => setTimeout(resolve, SLOW_NETWORK_MS));
  try {
    const first = await Promise.race([network, slow]);
    if (first) return first;
  } catch {
    // offline: fall back to the saved copy
  }
  return (await shell.match(key)) ?? network;
}

async function savedFirst(request) {
  const shell = await caches.open(SHELL);
  const saved = await shell.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await shell.put(request, response.clone());
  return response;
}

/** Saves the scripts a version of the page uses, and forgets older versions' ones. */
async function keepScripts(page) {
  const html = await page.text();
  const wanted = new Set(
    [...html.matchAll(/["'](\/assets\/[^"']+)["']/g)].map(
      (match) => new URL(match[1], location.origin).href,
    ),
  );
  const shell = await caches.open(SHELL);
  for (const url of wanted) {
    if (!(await shell.match(url))) await shell.add(url).catch(() => {});
  }
  for (const saved of await shell.keys()) {
    if (new URL(saved.url).pathname.startsWith("/assets/") && !wanted.has(saved.url))
      await shell.delete(saved);
  }
}

let picturesSinceTrim = 0;

/**
 * A picture, saved the first time it's seen. Most image servers (Xbox's, the Microsoft
 * Store's, Steam's, Wikipedia's) allow this (CORS), so each is saved at its real size. Xbox
 * 360 achievement icons come from one that doesn't (image-ssl.xboxlive.com), so those come
 * through the relay instead.
 */
async function picture(request) {
  const pictures = await caches.open(PICTURES);
  const saved = await pictures.match(request.url);
  if (saved) return saved;
  const sameSite = new URL(request.url).origin === location.origin;
  let response;
  try {
    response = await fetch(
      sameSite ? request : new Request(request.url, { mode: "cors", credentials: "omit" }),
    );
  } catch {
    const url = new URL(request.url);
    if (!url.hostname.endsWith(".xboxlive.com")) return fetch(request); // shown, not saved
    try {
      response = await fetch(`/relay/${url.host}${url.pathname}${url.search}`);
      if (!(response.headers.get("content-type") ?? "").startsWith("image/")) throw new Error();
    } catch {
      return fetch(request); // shown, but not saved
    }
  }
  if (response.ok) {
    await pictures.put(request.url, response.clone()).catch(() => {});
    if (++picturesSinceTrim >= 50) {
      picturesSinceTrim = 0;
      const keys = await pictures.keys();
      for (const old of keys.slice(0, Math.max(0, keys.length - MAX_PICTURES)))
        await pictures.delete(old);
    }
  }
  return response;
}
