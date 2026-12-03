# achievement-hunter

Track, explore, and have more fun with Xbox achievements.

## Quick start

Requires [uv](https://docs.astral.sh/uv/).

```sh
uv sync
uv run achievement-hunter login     # enter the code shown at microsoft.com/link
uv run achievement-hunter summary   # gamerscore + recently played games
uv run achievement-hunter game "borderlands 2"
uv run achievement-hunter logout
```

Credentials are stored in your OS keychain (macOS Keychain, Windows Credential Manager,
or Secret Service on Linux), and refreshed automatically.

## Development

```sh
uv sync                        # install deps, including dev tools
uv run pre-commit install      # run format/lint/type checks on every commit
uv run pytest                  # tests (with coverage)
uv run ruff check . && uv run ruff format . && uv run mypy src tests
```

### Layout

```
src/achievement_hunter/
  cli.py             Typer CLI (entry point: `achievement-hunter`)
  microsoft_auth.py  Microsoft account sign-in (device-code flow) + token refresh
  token_store.py     Keychain-backed token storage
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
  have achievements — don't filter on it.
- **No rarity data** is returned by the v2 achievements endpoint for our account.

## Sign-in caveat

Sign-in currently borrows the Xbox app's public client ID via `login.live.com`. That's fine
for personal use, but **before sharing the app** it must switch to our own Microsoft Entra
app registration (which needs a free Azure directory — personal accounts can't register
apps on their own).
