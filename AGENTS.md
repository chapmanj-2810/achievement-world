# Working on Achievement World

Notes for AI coding agents (and anyone else) working in this repo. The [README](README.md)
covers what the app does, how to run it and how releasing works; this covers how we work
and what we've learned the hard way.

## How we work

- **Branch off `main`, one PR per change.** `main` is protected: changes go through a PR and
  need the `browser` check to pass.
- **Merge only when the owner says so**, and only once CI is green. After merging, delete the
  branch (GitHub and local), `git fetch --prune`, and pull `main`.
- **PRs are read by a non-engineer.** Use a plain-English title (what changes for the user),
  then a **What's changed** section and a **How it was checked** section, and say what to try
  on the [preview](README.md#releasing), on a phone if it matters. Keep it short. Always add
  a label (`enhancement`, `bug`, `documentation` or `accessibility`).
- **Write for the user** in the app too: plain British English, no jargon.

## Privacy: this repo is public

- Never commit real account data: Xbox IDs (xuids), gamertags, emails, tokens, or snapshots
  of real responses. Tests use made-up data (`browser/tests/fakes.ts`, `browser/e2e/fakes.ts`).
- Never commit local tool state (e.g. `.wrangler/` records where requests came from) or
  secrets. Cloudflare credentials live only in GitHub's repository secrets.
- Read the staged diff for any of the above before every commit.
- **The About and privacy page (`browser/src/ui/AboutPage.tsx`) must stay true.** If a change
  affects what the app stores, sends or contacts, update that page and its "Last updated"
  date in the same PR. Never use Microsoft or Xbox logos, or imply Microsoft endorses the app.

## Accessibility

[ACCESSIBILITY.md](ACCESSIBILITY.md) is our public promise: WCAG 2.2 AA as the aim. Keep it
true, and update its known limitations when you fix or find one.

- **Every control works from the keyboard,** with the visible focus outline. Drag, swipe and
  hover need a keyboard or menu alternative (as the hall of fame's ⋯ menu does).
- **Name things for screen readers.** Use real buttons, links, headings and labels. An
  icon-only button gets an `aria-label`; pictures whose text is next to them get `alt=""`.
  Announce changes that happen out of sight (see `say()` in `ProfilePage.tsx`).
- **Contrast is 4.5:1 for text,** light and dark. Use `--accent-ink` for green text and
  `--accent-fill` behind white text, not `--accent`, which is for shapes and lines.
- **Never colour alone:** pair it with words or an icon.
- **Respect "reduce motion":** check `prefers-reduced-motion` for any animation or smooth
  scroll.
- `e2e/accessibility.spec.ts` scans every page with axe. A new page or screen gets added to
  its list. Tests find things by role and name (`getByRole`), which checks the names too.

## Checking changes

- `npm run check` (format, lint, types, unit tests) runs before every commit via
  `.githooks/pre-commit`. `npm run fix` sorts out formatting.
- `npm run test:e2e` runs the browser tests in Chrome and Safari at desktop and phone sizes.
  Add tests for what you change, and make sure a new test fails without the fix.
- **Look at it.** Screenshot changed screens at phone and desktop sizes, light and dark, and
  check them. Many bugs here have been phone-only.
- Keep scratch files (screenshot scripts, temporary configs) outside `browser/`: Biome
  checks everything in there, so stray files fail the pre-commit check.

## Lessons learned

- **The service worker can serve old files after an update.** Files in `public/` keep the
  same name across versions, and on a slow connection the offline copy wins. Anything a new
  version depends on should be bundled through Vite (hashed names), not fetched from
  `public/`. This is why the icons are built into the page (`src/ui/icons.svg`), and why the
  styles and the Mythic pictures are imported through Vite. The live address also lets
  browsers keep `public/` files for 4 hours without checking (Cloudflare's browser cache
  setting), so a changed `public/` file can be paired with a new page.
- **Sign-in redirect URIs must match exactly,** including the slash at the end. Each address
  sign-in works on (live, preview, `localhost:5173`) is registered in Microsoft Entra.
- **The content security policy** (`public/_headers`) allows no inline styles or scripts and
  only lists specific servers. A new image or data source needs adding there, or it's
  silently blocked.
- **Xbox's APIs are undocumented and quirky.** Read the README's Xbox API notes before
  touching `src/xbox/`, and check assumptions against a real response rather than guessing.
