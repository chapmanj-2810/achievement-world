# Achievement World

Track, explore, and have more fun with Xbox achievements.

Formerly Achievement Hunter. Data saved under the old name (your sign-in, settings, hall of
fame and cached artwork) moves across automatically the first time the app runs.

## Browser version (in progress)

Achievement World is being rebuilt to run entirely in the browser, at
https://achievement-world.pages.dev, with each person's sign-in and data kept on their own
device. See [the plan](docs/browser-version-plan.md). It lives in [`browser/`](browser/):

```sh
cd browser
npm install
npm run preview      # the built site + relay at http://localhost:5173 (sign-in works here)
npm run check        # format/lint (Biome), types (tsc), unit tests (Vitest)
npm run test:e2e     # end-to-end tests in Chrome and Safari (desktop and phone), with Microsoft and Xbox faked
```

```
browser/
  src/auth/          Microsoft sign-in (PKCE) and the Xbox pass, kept in IndexedDB
  src/xbox/          Xbox data requests, through the relay
  src/session.ts     Start-up, and your profile and games kept on the device (used offline)
  src/network.ts     Requests, with "no connection" told apart from other failures
  src/games.ts       Games page search, filters and sorting
  src/xbox/achievements.ts  Achievements (modern and Xbox 360), rarity, store details
  src/artwork.ts     Banners for games Xbox has no pictures of, found by name
  src/profile.ts     Profile stats, rarest achievements, and the hall of fame
  src/timeline.ts    Your progress over time, including unlocks Xbox has no date for
  src/settings.ts    Your settings, kept on the device
  src/backup.ts      Backup files of your settings and hall of fame
  src/ui/            Screens (Preact)
  functions/relay/   The relay (a Cloudflare Pages Function): passes requests on to Xbox,
                     and to Microsoft Store and Steam searches (public JSON only)
  public/            Styles, fonts, icons and security headers
  public/sw.js       The service worker: the app's files and pictures, for offline use
  public/manifest.webmanifest  Name, icon and colours for adding it to a home screen
```

Merging to `main` deploys it, once CI passes. Deploys use the `CLOUDFLARE_API_TOKEN`
(Cloudflare Pages: Edit, made 2026-12-03, **expires after a year**) and
`CLOUDFLARE_ACCOUNT_ID` repository secrets.

So far it has sign-in, the Games page, each game's page, and the profile (stats, your
rarest achievements, your hall of fame (kept on the device for each Xbox account, and
kept when you sign out), and a chart of your progress over time), and Settings. Settings
and the hall of fame stay on each device: **Download a backup** in Settings saves them to
a file, and **Restore from a backup** brings them back (settings replaced, hall of fame
added to). Your games are kept on the
device, so the app opens instantly; a copy over five minutes old is shown while a new one
loads, and **Refresh** fetches one straight away. Each game's achievements are kept until
its progress changes (or for a day), and its description and banner for a day. Banners
come from the game's store screenshots, or for delisted Xbox 360 games the 360
Marketplace background, or else a screenshot found by searching the Microsoft Store,
Steam and Wikipedia for the game's name (kept for good once found; "nothing found" is kept
for 30 days). Old Xbox 360 box art is only on plain http, so it comes through the relay
too (images only, from the Xbox 360 Marketplace).

**On a phone**, add it to the home screen (iPhone: Safari → Share → Add to Home Screen;
Android: Chrome → Install app). It then opens full screen with its own icon, and Safari
doesn't clear its data after seven days unvisited. **Offline**, it opens with whatever is
saved on the device, however old, and says so: your games, the games you've opened, your
profile and Settings, and the pictures you've seen (a service worker keeps the app's files
and up to 2,000 pictures; Xbox 360 achievement icons are fetched through the relay, as
their server doesn't let them be saved directly). Refresh and signing in wait for a
connection. Being offline, or Microsoft's servers having trouble, never signs you out:
only Microsoft refusing the saved sign-in does. Pictures are forgotten when you sign out.

The Python app below keeps working until the browser version replaces it. To move its
settings and hall of fame across, run `uv run achievement-world export-backup` (it saves
a backup file to Downloads), then restore that file in the browser version's Settings.

## Quick start

Requires [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run achievement-world serve     # web app at http://localhost:8000 (sign in from the browser)
```

Or from the terminal:

```sh
uv run achievement-world login     # enter the code shown at microsoft.com/link
uv run achievement-world summary   # gamerscore + recently played games
uv run achievement-world game "borderlands 2"   # --show-secrets to reveal secrets, --rarest to sort by rarity
uv run achievement-world export-backup   # settings + hall of fame, for the browser version
uv run achievement-world logout
```

Credentials are stored in your OS keychain (macOS Keychain, Windows Credential Manager,
or Secret Service on Linux), and refreshed automatically.

The web app has two pages, linked from the top bar:

- **Games** (the start page): every game you've played, with search, filters and sorting.
- **Profile** (or click your gamertag): your stats, your rarest achievements, your hall of
  fame, and a chart of your progress over time (gamerscore, achievements, games played,
  games completed or Mythic games).

Locked secret achievements are hidden until you click them. To always show them, turn on
**Settings → Always show secret achievements**. Settings are saved in
`~/.config/achievement-world/settings.json` and the CLI follows them too.

Your **hall of fame** (the achievements you're proudest of) is on your profile. Add
achievements by clicking an empty slot, or from the ⋯ menu on any unlocked achievement. It's
saved in `~/.config/achievement-world/hall-of-fame.json`.

## Development

```sh
uv sync                        # install deps, including dev tools
uv run pre-commit install      # run format/lint/type checks on every commit
uv run pytest                  # tests (with coverage)
uv run ruff check . && uv run ruff format . && uv run mypy src tests
```

### Layout

```
src/achievement_world/
  cli.py             Typer CLI (entry point: `achievement-world`)
  web/               FastAPI + Jinja web UI (`achievement-world serve`)
  session.py         Sign-in state + cached Xbox credentials, shared by CLI and web
  microsoft_auth.py  Microsoft account sign-in (device-code flow) + token refresh
  token_store.py     Keychain-backed token storage
  settings.py        User preferences (JSON file)
  hall_of_fame.py    The user's hall of fame (JSON file)
  backup.py          Backup file of settings + hall of fame, for the browser version
  artwork.py         Fallback screenshots for delisted games (Microsoft Store, Steam, Wikipedia)
  xbox_auth.py       Microsoft token -> Xbox Live XSTS credentials
  xbox_client.py     Xbox Live API client (profile, title history, achievements)
  models.py          App-facing data models
  errors.py          Exception hierarchy
tests/               pytest suite; HTTP is mocked with respx, keychain with an in-memory backend
```

## Xbox API notes

These Xbox Live endpoints aren't officially documented for third-party use. Quirks we rely on:

- **Xbox 360 titles** (`sourceVersion: 1` in title history) need achievements contract v1:
  `/titleachievements` lists every achievement, `/achievements` lists only unlocked ones.
  Modern titles use contract v2 on `/achievements`.
- **Title history often reports `totalAchievements: 0`** for modern titles even when they
  have achievements — don't filter on it alone.
- **Apps are hidden** by leaving out titles with no gamerscore and no achievements. Title
  history can't be trusted to tell apps apart: Halo Waypoint has `type: "Game"`, while real
  games like The Witcher 3 have `mediaItemType: "Application"`.
- **Rarity** ("% of gamers unlocked this", as `rarity.currentPercentage`) only comes with newer
  contract versions: v4 on `/achievements` for modern titles, v3 on both endpoints for Xbox 360.
  Every achievement has it, locked or not. Xbox's own categories are Common and Rare (under
  10%); Ultra rare (under 1%) is ours.
- **Unlocked only:** modern `/achievements` takes `unlockedOnly=true`; the 360 `/achievements`
  endpoint only lists unlocked ones anyway. The profile page's rarest-achievements showcase uses
  this (one request per game, kept until that game's progress changes).
- **Store box art** (`store-images.s-microsoft.com`) is the full-resolution original unless a
  width is requested (`?w=480`): unsized, the games page's ~90 tiles came to 34 MB. `format=jpg`
  would shrink PNG art further, but turns transparent backgrounds black.
- **Placeholder unlock dates** (e.g. `1753-01-01`) mean "unlocked offline, time unknown".
- **Xbox 360 achievement icons** come from
  `https://image-ssl.xboxlive.com/global/t.{titleId:x}/ach/0/{imageId:x}`.
- **Mythic** comes from title history (`achievement.isMythic`): every base-game achievement
  unlocked. Xbox computes it server-side; DLC doesn't count, so a game can be Mythic below 100%.
- **Backward compatibility** comes from title history `devices`: a 360 title that lists
  `XboxSeries` (or `XboxOne`) plays on current consoles; one that lists only `Xbox360` doesn't.
  Top-level `devices` only describes the primary store product (MCC reports just `PC`), so we
  request the `productid` decoration and merge every product's devices.
- **Game descriptions and screenshots** come from titlehub
  `titles/titleid({id})/decoration/detail,image`. Xbox 360 games that aren't backward compatible
  have no store listing, so no screenshots (their `WideBackgroundImage` is mostly black).
  For those, `artwork.py` first uses the old Xbox 360 Marketplace image store
  (`download.xbox.com/content/images/66acd000-77fe-1000-9115-d802{titleid hex}/1033/`), which
  still has official box art (`boxartlg.jpg`) and a 1280x720 `background.jpg` for every 360
  game, matched by title ID (plain http only). Failing that, it looks for a screenshot on the
  Microsoft Store (remasters/PC releases), then Steam, then English Wikipedia, with strict name
  matching. Only the game's **name** is
  sent to those services (no Xbox data or tokens, via a separate HTTP client), and results are
  cached in `~/.cache/achievement-world/screenshots.json`. Games with no match get a blurred
  box-art backdrop. `images-eds.xboxlive.com` only works over plain http, but
  `images-eds-ssl.xboxlive.com` serves the same images over https.

## Progress over time

Xbox 360 achievements earned offline have no unlock date (Xbox returns a placeholder such as
1753-01-01). But each game's unlocks come back newest first, with the undated ones in their
true places, so each undated unlock happened between the dated unlocks either side of it. With
no dated unlock on one side, the bounds are **when you got your first Xbox** (Settings; the
earliest dated unlock if not set) and when the game was last played. The chart shades the band
between the highest and lowest the totals could have been. A game counts as played from its
first unlock and completed at its last. Mythic is looser: Xbox doesn't mark which achievements
are DLC (360 `flags` don't separate them, and modern ones share one `productId`), so a game
became Mythic sometime between its first unlock and its last. See `timeline.py`.

Things that don't help: the activity feed (`avty.xboxlive.com`, "posts") only goes back two
years and has nothing Xbox doesn't already date; store release dates for 360 games are often
the Games on Demand listing date (Modern Warfare: 2010), so they can't bound anything. Some
"last played" times are a shared 2022 migration stamp, which leaves the band open until then.

## Web app speed

Nearly all the waiting is on Xbox Live (0.4–1.3 s per request), so the web app avoids asking:

- The **overview** (profile + game list) is kept for 5 minutes. After that, pages still get the
  kept copy instantly while a fresh one loads in the background. **Refresh** waits for fresh data.
- Each **game's achievements** are kept until its progress changes (or for a day), and shared by
  the game page, the rarest showcase and the hall of fame picker. **Store details** are kept a day.
- The **rarest showcase** needs every game's unlocks, so it lives on the Profile page and loads
  after that page appears. Browsing games never sets it off.
- **Chrome preloads a game page** when the pointer rests on a link to it
  ([speculation rules](https://developer.chrome.com/docs/web-platform/prerender-pages), sent as
  a `Speculation-Rules` header since the CSP allows no inline scripts). Chrome turns this off
  while DevTools or a test tool is attached, so check it in a normal window.

Everything is held in memory, so restarting the app starts from scratch.

## Fonts

Headings and big numbers use [Space Grotesk](https://github.com/floriankarsten/space-grotesk);
text uses [Manrope](https://github.com/googlefonts/manrope). Both are under the SIL Open Font
License (copies in `web/static/fonts/`) and are served by the app itself, never from a font CDN.
Manrope's `|` looks like a capital I ("Xbox Series X|S" reads "XIS"), so the stylesheet leaves
that one character out of Manrope and it comes from Space Grotesk.

## Web app security

The web app is single-user and only listens on `127.0.0.1`. Tokens stay in the keychain and
never reach the browser. It rejects unexpected `Host` headers (DNS rebinding) and
cross-origin `POST`s (CSRF: `Sec-Fetch-Site`, falling back to `Origin`), and sends a strict
Content-Security-Policy.

## Sign-in caveat

The Python app's sign-in borrows the Xbox app's public client ID via `login.live.com`, which
is fine for personal use. The browser version uses our own Microsoft Entra app registration,
Achievement World (personal Microsoft accounts only).
