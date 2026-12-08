# Achievement World

[![CI](https://github.com/chapmanj-2810/achievement-world/actions/workflows/ci.yml/badge.svg)](https://github.com/chapmanj-2810/achievement-world/actions/workflows/ci.yml)

Track, explore, and have more fun with Xbox achievements.

**[Open Achievement World](https://achievementworld.app)** on any phone or computer,
and sign in with your Microsoft account. It runs entirely in your browser: your sign-in and data are
kept on your own device, and no server holds anyone's data.

## Using it

- **Games** (the start page): every game you've played, with search, filters and sorting.
  Open a game for its achievements, rarity, description and banner art. Tag achievements
  **Multiplayer**, **Offline Co-op**, **Missable** or **DLC** from their ⋯ menu (Xbox doesn't say
  which they are), or tap **Select** (above the list) to tag many at once (for example,
  Locked, Select all, Multiplayer). Then filter a game's list by your tags, in two groups:
  how you play (Single player, Multiplayer, Offline Co-op) and content (Base game, DLC).
  Within a group, ticks add up; across groups, both apply. So untick Base game to see just
  the DLC, or tick only Multiplayer and DLC for the multiplayer DLC. Single player means
  tagged neither Multiplayer nor Offline Co-op, and Base game means not tagged DLC.
- **Profile** (or click your gamertag): your stats, your latest unlocks, your rarest
  achievements, your hall of fame (the achievements you're proudest of), and a chart of your
  progress over time (the past month, year, 5 years or all time).
- **Hunt:** plan what to go for next: whole games (even ones you haven't played, found on
  the Xbox store), or single achievements, added from the Hunt page or with "Hunt" on a
  game's page. It's laid out as a journey: the first goal still to finish is where you are,
  with your progress, checkpoints at 25, 50 and 75% of a game's gamerscore, and the rarest achievement
  still to get; the rest lie ahead, in your order (drag, or use the arrow keys or the ⋯
  menu). Progress comes from your Xbox data, never ticked by hand, so finished goals are
  stamped and left behind you by themselves. Each visit starts with what's moved on since
  you were last here (achievements unlocked in games you're hunting, goals finished,
  checkpoints passed), and those moments go in a dated journal, kept in your backups: one
  entry for each day you unlocked something in a game you're hunting.
- **Settings:** always show secret achievements (otherwise a locked secret is hidden until
  you click it), and when you got your first Xbox (for the progress chart).

Settings, tags, the hall of fame and your hunt are kept on each device (the hall of fame and
hunt separately for each Xbox account), and kept when you sign out. **Download a backup** in
Settings saves them to a file, and **Restore from a backup** brings them back (settings
replaced, hall of fame, tags and hunt added to), on the same device or another. It also
reads backups made by the old Python app.

Your games are kept on the device, so the app opens instantly; a copy over five minutes old
is shown while a new one loads, and **Refresh** fetches one straight away. Each game's
achievements are kept until its progress changes, or achievements are added to it. Rarity
percentages drift, so lists that show them are checked again weekly (monthly for Xbox 360
games); the progress chart doesn't need rarity, so it uses what's kept however old. A game's
description and banner are kept for a month.

**On a phone**, add it to the home screen (iPhone: Safari → Share → Add to Home Screen;
Android: Chrome → Install app). It then opens full screen with its own icon, and Safari
doesn't clear its data after seven days unvisited. **Offline**, it opens with whatever is
saved on the device, however old, and says so: your games, the games you've opened, your
profile and Settings, and the pictures you've seen. Refresh and signing in wait for a
connection. Being offline, or Microsoft's servers having trouble, never signs you out:
only Microsoft refusing the saved sign-in does. Pictures are forgotten when you sign out.

**Staying signed in:** Microsoft limits a browser app's sign-in to 24 hours at a time.
After that, the app sends you to Microsoft and straight back, with nothing to type while
you're still signed in there.

## Development

Found a problem, have an idea, or want to help? See [CONTRIBUTING.md](CONTRIBUTING.md) (and
the [code of conduct](CODE_OF_CONDUCT.md)). [ACCESSIBILITY.md](ACCESSIBILITY.md) says how we
make the app work for everyone, and how to report something that gets in the way. Working on
it, or pointing an AI coding agent at it? Read [AGENTS.md](AGENTS.md) first.

Requires [Node.js](https://nodejs.org/) 24. Everything lives in [`browser/`](browser/):

```sh
cd browser
npm install          # also turns on the checks that run before each commit
npm run preview      # the built site + relay at http://localhost:5173 (sign-in works here)
npm run check        # format/lint (Biome), types (tsc), unit tests (Vitest)
npm run fix          # fix formatting and simple lint problems
npm run test:e2e     # end-to-end tests in Chrome and Safari (desktop and phone), with Microsoft and Xbox faked
```

Before each commit, [`.githooks/pre-commit`](.githooks/pre-commit) blocks private keys,
large files and whitespace mistakes, and runs `npm run check` if anything in `browser/`
changed. CI runs the same checks plus the end-to-end tests on every PR.

### Releasing

1. **Open a PR.** CI runs the checks and, once they pass, publishes the preview to
   **https://preview.achievement-world.pages.dev** (the PR's "View deployment" button).
   The preview is `main` plus **every open PR that passes its checks**, merged together, so
   all the changes waiting to merge can be tried at once. Try it there, on a phone too. The
   preview keeps its own data, so sign in there once. Settings shows what's in it
   ("Version 1a2b3c4 (preview: #78, #80) · 6 Dec 2026"). It's rebuilt whenever a PR passes
   its checks, a PR closes or `main` changes. A PR that clashes with the others is left
   out until it's updated: the CI run's summary says which. Drafts and PRs from forks are
   never included.
2. **Merge.** Once CI passes on `main`, the live site updates. If several PRs merge close
   together, only the newest is published.
3. **Check.** Settings shows the version a device is running ("Version 1a2b3c4 · 4 Dec
   2026"), to match against the latest commit on `main`. An installed app picks up a new
   version the next time it opens with a connection; closing it fully and opening it again
   forces that.

**Undoing a bad release:** in the Cloudflare dashboard, go to Workers & Pages →
achievement-world → Deployments, find the last good production deployment, and choose
**⋯ → Rollback to this deployment**. That takes effect in seconds, with no rebuild. Then
fix the problem in a PR as usual; merging it publishes the fix over the rollback.

Deploys use the `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit, made 2026-12-03, **expires
after a year**) and `CLOUDFLARE_ACCOUNT_ID` repository secrets. Sign-in works on the live
site, the preview and `localhost:5173`, each registered as a redirect URI (single-page
application) on the Achievement World app registration in Microsoft Entra. Microsoft needs
an exact match, including the slash at the end: `https://preview.achievement-world.pages.dev/`.

**The address:** `achievementworld.app`, registered with Cloudflare (auto-renews yearly)
and added to the Pages project as a custom domain. The site used to be at
`achievement-world.pages.dev`, which still works: visitors with nothing saved there are sent
to the new address, and anyone with tags, settings or a hall of fame saved there is asked to
bring them across with a backup (see `browser/src/moved.ts`). Keep that address registered
in Entra until the old address is retired.

### Layout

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
  src/hunt.ts        Your hunt (games and achievements to go for next), and its progress
  src/journal.ts     Your hunt's journal, and what's moved on since you were last here
  src/storeGames.ts  Finding games on the Xbox store, for hunting ones you haven't played
  src/timeline.ts    Your progress over time, including unlocks Xbox has no date for
  src/settings.ts    Your settings, kept on the device
  src/tags.ts        Your achievement tags (Multiplayer, Offline Co-op, Missable, DLC), kept on the device
  src/backup.ts      Backup files of your settings, hall of fame, tags and hunt
  src/ui/            Screens (Preact), and the icons (icons.svg, built into the page)
  functions/relay/   The relay (a Cloudflare Pages Function): passes requests on to Xbox,
                     and to xbox.com, Microsoft Store and Steam searches (public JSON only)
  src/styles.css     The styles (bundled, so each version's has its own name)
  public/            Fonts, app icons and security headers
  public/sw.js       The service worker: the app's files and pictures, for offline use
  public/manifest.webmanifest  Name, icon and colours for adding it to a home screen
  tests/             Unit tests (Vitest)
  e2e/               End-to-end tests (Playwright), with Microsoft and Xbox faked
docs/                The plan the browser version was built to
AGENTS.md            How we work on it, and lessons learned
```

## Security

- **Sign-in** uses our own Microsoft Entra app registration, Achievement World (personal
  Microsoft accounts only), with PKCE. Tokens are kept in the browser's IndexedDB on your
  device and only sent to Microsoft and Xbox (Xbox data requests pass through the relay).
- **The relay** exists because Xbox's data services only let xbox.com read their answers.
  It keeps nothing (no storage, no logging), only makes GET requests to the exact servers
  it lists, only forwards the request headers each one needs, only answers pages on this
  site, and only passes back JSON or plain pictures, with its own security headers.
- **A strict content security policy** (`browser/public/_headers`): only the app's own
  scripts and styles, no third-party scripts, and a fixed list of places it can talk to.
- **The repo and deploys:** GitHub's secret scanning (with push protection) and Dependabot
  alerts are on. CI only gives the Cloudflare token to the steps that publish, and the live
  site only accepts deploys from `main`.
- **Found a problem?** Report it privately: see [SECURITY.md](SECURITY.md).

## Privacy and legal notices

The app's [About and privacy](https://achievementworld.app/about) page
(`browser/src/ui/AboutPage.tsx`, linked from every page's footer) is its privacy statement,
which Microsoft's [API terms](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use)
require. It also carries the trademark notice from Microsoft's
[trademark guidelines](https://www.microsoft.com/en-us/legal/intellectualproperty/trademarks/usage/general)
and the notice that Xbox's [Game Content Usage Rules](https://www.xbox.com/en-GB/developers/rules)
ask for. The same page's address is the privacy statement URL on the Microsoft Entra app
registration. Achievement World isn't affiliated with or endorsed by Microsoft.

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
  That server doesn't let other websites read its pictures, so the service worker fetches
  them through the relay to save them for offline use.
- **Mythic** comes from title history (`achievement.isMythic`): every base-game achievement
  unlocked. Xbox computes it server-side; DLC doesn't count, so a game can be Mythic below 100%.
- **Backward compatibility** comes from title history `devices`: a 360 title that lists
  `XboxSeries` (or `XboxOne`) plays on current consoles; one that lists only `Xbox360` doesn't.
  Top-level `devices` only describes the primary store product (MCC reports just `PC`), so we
  request the `productid` decoration and merge every product's devices.
- **Game descriptions and screenshots** come from titlehub
  `titles/titleid({id})/decoration/detail,image`. Xbox 360 games that aren't backward compatible
  have no store listing, so no screenshots (their `WideBackgroundImage` is mostly black).
  For those, `browser/src/artwork.ts` first uses the old Xbox 360 Marketplace image store
  (`download.xbox.com/content/images/66acd000-77fe-1000-9115-d802{titleid hex}/1033/`), which
  still has official box art (`boxartlg.jpg`) and a 1280x720 `background.jpg` for every 360
  game, matched by title ID (plain http only, so it comes through the relay). Failing that,
  it looks for a screenshot on the Microsoft Store (remasters/PC releases), then Steam, then
  English Wikipedia, with strict name matching. Only the game's **name** is sent to those
  services (no Xbox data or tokens). A find is kept for good, and "nothing found" for 30
  days. Games with no match get a blurred box-art backdrop.
- **Image hosts:** `images-eds.xboxlive.com` only works over plain http, but
  `images-eds-ssl.xboxlive.com` serves the same images over https.
- **Games you haven't played** come from xbox.com's game search
  (`emerald.xboxservices.com/xboxcomfd/search/games`, through the relay). Unlike the Microsoft
  Store's own search, which only lists PC versions, it has console versions and backward
  compatible Xbox 360 games. It wants an `MS-CV` correlation ID, which the relay makes up fresh
  for each search, and its answers are about 300 KB, so the relay passes back only each
  product's ID, name, kind, consoles and picture. Add-ons are `Durable` rather than `Game`;
  games only on PC are left out, as a PC version can have its publisher's achievements instead
  of Xbox's. The search doesn't give the Xbox title ID, so the product catalogue
  (`displaycatalog.mp.microsoft.com/v7.0/products`, which lets other websites read it) is
  asked for the game being added: `AlternateIds` has `XboxTitleId`, and the `XblAchievements`
  attribute (or, on older games, `XboxLive`) says it has achievements. An Xbox 360 game
  playable on newer consoles is sold in a newer package (`PackageIdentityName` starting
  `Xbox360BackwardCompatibil.`) with its own title ID; the original 360 one, which your
  history and its achievements use, is only in `ProductGroupName`, in hexadecimal:
  `[Fission] Halo 3 (4D5307E6)`. Such a goal remembers it's a 360 game, so its list is asked
  for the 360 way. The catalogue answer is large (~40 KB compressed per game), so it's only
  fetched for the game being added. A goal keyed by that title ID becomes live progress as
  soon as the game shows up in your title history.

## Progress over time

Xbox 360 achievements earned offline have no unlock date (Xbox returns a placeholder such as
1753-01-01). But each game's unlocks come back newest first, with the undated ones in their
true places, so each undated unlock happened between the dated unlocks either side of it. With
no dated unlock on one side, the bounds are **when you got your first Xbox** (Settings; the
earliest dated unlock if not set) and when the game was last played. The chart shades the band
between the highest and lowest the totals could have been. A game counts as played from its
first unlock and completed at its last. Mythic is looser: Xbox doesn't mark which achievements
are DLC (360 `flags` don't separate them, and modern ones share one `productId`), so a game
became Mythic sometime between its first unlock and its last. See `browser/src/timeline.ts`.

The chart opens on the past year, which only needs the games played in it: nothing is unlocked
in a game after you last played it, so working back from today's totals (in title history)
gives exact totals for the year. The rest of your history loads afterwards, for the longer
ranges. (If an undated unlock in one of those games could be older than any of them, and you
haven't said when you got your first Xbox, it reads everything first.)

Things that don't help: the activity feed (`avty.xboxlive.com`, "posts") only goes back two
years and has nothing Xbox doesn't already date; store release dates for 360 games are often
the Games on Demand listing date (Modern Warfare: 2010), so they can't bound anything. Some
"last played" times are a shared 2022 migration stamp, which leaves the band open until then.

## Fonts

Headings and big numbers use [Space Grotesk](https://github.com/floriankarsten/space-grotesk);
text uses [Manrope](https://github.com/googlefonts/manrope). Both are under the SIL Open Font
License (copies in `browser/public/fonts/`) and are served by the app itself, never from a font CDN.
Manrope's `|` looks like a capital I ("Xbox Series X|S" reads "XIS"), so the stylesheet leaves
that one character out of Manrope and it comes from Space Grotesk.

## Licence

[MIT](LICENSE): you're free to use, change and share the code, as long as you keep the
copyright and licence notice, crediting this project. The fonts keep their own licence
(above). Xbox is a trademark of Microsoft; this project isn't affiliated with Microsoft.
