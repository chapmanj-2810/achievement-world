"""Command-line interface: `achievement-hunter --help`."""

import webbrowser
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

import httpx
import typer
from rich.console import Console
from rich.table import Table

from achievement_hunter import __version__, xbox_auth
from achievement_hunter.errors import AchievementHunterError
from achievement_hunter.microsoft_auth import MicrosoftAuth
from achievement_hunter.models import Achievement, Generation, TitleProgress
from achievement_hunter.token_store import KeyringTokenStore, TokenStore
from achievement_hunter.xbox_client import XboxClient

HTTP_TIMEOUT_SECONDS = 15

app = typer.Typer(no_args_is_help=True, help="Track, explore, and have fun with Xbox achievements.")
console = Console()


def make_token_store() -> TokenStore:
    return KeyringTokenStore()


@contextmanager
def _http() -> Iterator[httpx.Client]:
    with httpx.Client(
        timeout=HTTP_TIMEOUT_SECONDS,
        headers={"User-Agent": f"achievement-hunter/{__version__}"},
    ) as http:
        try:
            yield http
        except AchievementHunterError as error:
            console.print(f"[red]{error}[/red]")
            raise typer.Exit(1) from None
        except httpx.HTTPError as error:
            console.print(f"[red]Network error: {error}[/red]")
            raise typer.Exit(1) from None


@contextmanager
def _xbox() -> Iterator[XboxClient]:
    with _http() as http:
        token = MicrosoftAuth(http, make_token_store()).access_token()
        yield XboxClient(http, xbox_auth.authenticate(http, token))


@app.command()
def login() -> None:
    """Sign in with your Microsoft account (opens microsoft.com/link)."""
    with _http() as http:
        auth = MicrosoftAuth(http, make_token_store())
        code = auth.start_device_login()
        console.print(
            f"\nGo to [link]{code.verification_uri}[/link] and enter code: "
            f"[bold cyan]{code.user_code}[/bold cyan]\n"
        )
        webbrowser.open(code.verification_uri)
        with console.status("Waiting for you to finish signing in..."):
            auth.complete_device_login(code)
        profile = XboxClient(http, xbox_auth.authenticate(http, auth.access_token())).profile()
    console.print(f"[green]Signed in as {profile.gamertag}.[/green]")


@app.command()
def logout() -> None:
    """Forget saved credentials."""
    make_token_store().clear()
    console.print("Signed out.")


@app.command()
def summary(
    limit: Annotated[int, typer.Option(help="Number of recent games to show.")] = 10,
) -> None:
    """Your gamerscore and recently played games."""
    with _xbox() as xbox:
        profile = xbox.profile()
        titles = xbox.title_history()

    console.print(f"\n🎮 [bold]{profile.gamertag}[/bold] — {profile.gamerscore:,} G\n")
    table = Table(title="Recently played")
    table.add_column("Game")
    table.add_column("Platform")
    table.add_column("Achievements", justify="right")
    table.add_column("Gamerscore", justify="right")
    table.add_column("Progress", justify="right")
    for title in titles[:limit]:
        table.add_row(
            title.name,
            "Xbox 360" if title.generation is Generation.XBOX_360 else "Xbox",
            _fraction(title.current_achievements, title.total_achievements),
            f"{title.current_gamerscore}/{title.total_gamerscore}",
            f"{title.progress_percentage:.0f}%",
        )
    console.print(table)


@app.command()
def game(name: Annotated[str, typer.Argument(help="Part of the game's name.")]) -> None:
    """List achievements for a game you've played."""
    with _xbox() as xbox:
        title = _find_title(xbox.title_history(), name)
        achievements = xbox.achievements(title)

    unlocked = sorted(
        (a for a in achievements if a.unlocked_at), key=lambda a: a.unlocked_at or 0, reverse=True
    )
    locked = [a for a in achievements if not a.is_unlocked]
    console.print(
        f"\n[bold]{title.name}[/bold] — {len(unlocked)}/{len(achievements)} unlocked, "
        f"{sum(a.gamerscore for a in unlocked)}/{sum(a.gamerscore for a in achievements)} G\n"
    )
    table = Table()
    table.add_column("")
    table.add_column("Achievement")
    table.add_column("G", justify="right")
    table.add_column("Unlocked")
    for a in [*unlocked, *locked]:
        table.add_row(
            "🏆" if a.is_unlocked else "🔒",
            _achievement_label(a),
            str(a.gamerscore),
            a.unlocked_at.strftime("%d %b %Y") if a.unlocked_at else "",
        )
    console.print(table)


def _fraction(current: int, total: int) -> str:
    # titlehub reports total_achievements as 0 for many modern titles.
    return f"{current}/{total}" if total else str(current)


def _find_title(titles: list[TitleProgress], query: str) -> TitleProgress:
    query_lower = query.casefold()
    matches = [t for t in titles if query_lower in t.name.casefold()]
    exact = [t for t in matches if t.name.casefold() == query_lower]
    if exact:
        return exact[0]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise AchievementHunterError(f"No game matching '{query}' in your history.")
    names = ", ".join(t.name for t in matches[:5])
    raise AchievementHunterError(f"'{query}' matches several games: {names}. Be more specific.")


def _achievement_label(achievement: Achievement) -> str:
    if achievement.is_secret and not achievement.is_unlocked:
        return "[dim]Secret achievement[/dim]"
    return f"{achievement.name}\n[dim]{achievement.description}[/dim]"
