# Contributing

Thanks for your interest in Achievement World. Taking part means following the
[code of conduct](CODE_OF_CONDUCT.md).

## Reporting a problem or suggesting an idea

[Open an issue](https://github.com/chapmanj-2810/achievement-world/issues/new/choose) and pick
**Report a problem**, **Report an accessibility problem** or **Suggest an idea**. Before you do, check the existing issues in case
it's already there.

- **Keep your details private.** Issues are public. Don't include your gamertag, Xbox ID,
  email, or anything copied from the app's sign-in. Crop or blur screenshots if needed.
- **Security problems** go in a private report instead: see [SECURITY.md](SECURITY.md).
- It helps to say which version you're on (shown at the bottom of Settings), and your
  device and browser.

## Changing the code

This is a personal project, so please **open an issue first** to talk about a change before
working on it. That way nobody spends time on something that won't be merged.

When you're ready:

1. Read the [README's Development section](README.md#development) for setting up and running
   the checks, and [AGENTS.md](AGENTS.md) for how we work and what we've learned.
2. Branch off `main` and keep each pull request to one change.
3. Add or update tests for what you change, and run `npm run check` and `npm run test:e2e`
   in `browser/`.
4. Open a pull request and fill in the template. CI runs every check, and the maintainer
   reviews and merges it.

A few rules matter more than most:

- **Never commit real account data** (gamertags, Xbox IDs, emails, tokens, saved responses).
  Tests use made-up data.
- **Keep the About and privacy page true.** If a change affects what the app stores, sends or
  contacts, update that page in the same pull request.
- **No Microsoft or Xbox logos,** and nothing that suggests Microsoft endorses the app.
- **Keep it accessible.** Everything must work with a keyboard and a screen reader, with
  readable contrast in light and dark mode: see [ACCESSIBILITY.md](ACCESSIBILITY.md).
- **Write for players:** plain British English, no jargon.

By contributing, you agree your work is shared under the project's [MIT licence](LICENSE).
