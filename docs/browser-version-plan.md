# Plan: Achievement World in the browser

**Goal:** Achievement World runs on any phone or computer from a web address. Each person's
sign-in and data stay on their own device. The repo is the only thing needed to run it: no
Mac, and no server holding anyone's data.

**Status:** proposed, for approval. The sign-in test on the `experiment-browser-signin`
branch showed the approach works (December 2026).

## How it fits together

```
 Your phone or computer                        The internet
┌──────────────────────────────┐
│ Achievement World            │   sign-in    ┌──────────────────────┐
│  - the app's code (static)   │─────────────▶│ Microsoft            │
│  - your sign-in              │              └──────────────────────┘
│  - your Xbox data (cached)   │  Xbox pass   ┌──────────────────────┐
│  - hall of fame, settings    │─────────────▶│ Xbox sign-in         │
└──────────────────────────────┘              └──────────────────────┘
               │ data requests                ┌──────────────────────┐
               └──────────▶ Relay ───────────▶│ Xbox data, artwork   │
                       (stores nothing)       └──────────────────────┘
```

- **The site** is just files: the app's code, styles and icons. It holds no data, so it can
  be hosted for free and be public.
- **Your device** holds everything personal, in the browser's own storage.
- **The relay** passes requests on to the services that don't let other websites read their
  answers, and passes the answers back. It keeps nothing and only reaches a short list of
  services:

  | Service | Why it needs the relay |
  |---|---|
  | Xbox data (games, achievements, profile) | Only lets xbox.com read it |
  | Microsoft Store search, Steam | Used to find banner art; neither allows other websites |
  | Xbox 360 Marketplace images | Only served over plain http, which secure sites can't show |

  Microsoft sign-in, the Xbox sign-in steps, Microsoft's product catalogue and Wikipedia
  allow other websites, so the browser talks to them directly.

## Hosting

**Cloudflare**, on its free plan, for both the site (Cloudflare Pages) and the relay
(Cloudflare Workers), under one account. The free plan allows 100,000 relay requests a
day. A full first load of a large Xbox history is a few hundred requests, and later visits
only fetch what changed, so this is far more than one person needs. It would only need
revisiting if the app became popular.

Merging a PR deploys it automatically, once the checks pass. The address would be
`achievement-world.pages.dev`, unless you'd like your own domain (about £10 a year).

## How it's built

- **Language:** TypeScript, which is JavaScript with type checks. It catches mistakes
  before they ship, much as mypy does for the Python today.
- **Screens:** built with Preact, a small, widely used library. It builds the page in the
  browser from the data, as the Python templates do on the server today.
- **Look:** today's styles, icons and fonts carry over almost unchanged. So does the
  progress chart's drawing code, which already runs in the browser.
- **Checks on every PR:** type checking, formatting, unit tests (Vitest) and real-browser
  tests (Playwright), the same standard as now. The 250 Python tests act as the
  specification: each feature's tests are ported along with it.
- **Security:**
  - A strict content security policy, as now.
  - No third-party scripts.
  - The relay only forwards the few request headers each service needs.
  - The relay only answers our own site.

## Things that work differently

- **Staying signed in.** Microsoft limits browser apps' sign-ins to 24 hours at a time.
  After that, the app sends you to Microsoft and straight back. While you're still signed
  in to Microsoft, that's a second of redirecting, with nothing to type. Doing the
  sign-in through the relay instead would keep you signed in for 90 days, but the relay
  would then handle long-lived sign-ins too. I'd start with the 24-hour version and only
  change it if the redirect is annoying in practice.
- **No syncing between devices.** Your phone and laptop each keep their own copy. Xbox data
  re-downloads on each one, but your hall of fame and settings would differ between them.
  A **backup file** (export and import) covers moving them, and also protects them if you
  clear your browser data.
- **iPhone storage.** Safari can delete a website's storage after seven days without a
  visit, but not for apps added to the home screen. So on iPhone you'd add it to your home
  screen (stage 7), which you'd want anyway.

## Stages

Each stage is its own PR or two, and ends with something you can open and use. The
current Python app keeps working throughout.

| # | Stage | What you get |
|---|---|---|
| 0 | **Foundations** | The new project and relay set up, with checks and automatic deployment. A live page at the real address that signs you in and shows your gamertag. |
| 1 | **Games page** | Your games with filters and sorting, cached on your device, with a Refresh button. |
| 2 | **Game page** | Achievements for modern and Xbox 360 games, rarity, secrets, descriptions and banner art. |
| 3 | **Profile** | Stats tiles, rarest achievements, showcase and hall of fame, with editing. |
| 4 | **Progress over time** | The progress chart, ported with its tests. |
| 5 | **Settings and backup** | Settings, the backup file, and a one-off import of your current hall of fame and settings. |
| 6 | **Polish** | Checking every page in Chrome and Safari, at phone and desktop sizes, against the current app. |
| 7 | **Phone install** | Home-screen icon, full-screen mode and offline browsing of what you've already seen (option 3 from earlier). |
| 8 | **Retire the Python app** | Once the browser version does everything, remove the old code (see decisions). |

**What I need from you, in stage 0 only:**

1. Create a free Cloudflare account. Then create an access token for deploying, and add it
   to the repo's GitHub settings. I'll give step-by-step instructions.
2. Add the live address as a second redirect URI on the Achievement World registration in
   Microsoft Entra.

## Decisions for you

1. **The command-line tool.** The Python app also has terminal commands (`summary`,
   `game`). Retire them with the rest in stage 8, or keep them? I'd retire them, since
   keeping two versions of everything in step doubles the work.
2. **Address.** The free `achievement-world.pages.dev`, or your own domain?
3. **Order.** Anything you'd like sooner? Stage 7 (phone install) could move up, for
   example, to try the app on your phone early.

## Risks

- **Unofficial Xbox routes.** Microsoft could change or block them, as is true today. A
  public app is more noticeable. If that happens, a paid Xbox data service (OpenXBL) could
  replace the relay's Xbox part.
- **Relay limits.** These only matter if the app becomes popular. Cloudflare's paid plan
  ($5 a month) raises the limit to 10 million requests a month.
- **The rebuild is large.** It's most of the app in a new language. Doing it in stages, and
  porting the tests alongside, keeps each step checkable.
