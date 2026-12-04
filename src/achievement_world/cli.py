"""Command-line interface: `achievement-world --help`."""

import json
import threading
import webbrowser
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated

import httpx
import typer
import uvicorn
from rich.console import Console
from rich.table import Table

from achievement_world.backup import backup_file_name, make_backup
from achievement_world.errors import AchievementHunterError
from achievement_world.hall_of_fame import HallOfFameStore
from achievement_world.models import (
    Achievement,
    Generation,
    Rarity,
    TitleProgress,
    format_percent,
    sort_for_display,
)
from achievement_world.old_name import move_data_folders
from achievement_world.session import XboxSession, make_http_client
from achievement_world.settings import SettingsStore
from achievement_world.token_store import KeyringTokenStore, TokenStore
from achievement_world.xbox_client import XboxClient

WEB_HOST = "127.0.0.1"  # never expose credentials beyond this machine
DOWNLOADS = Path.home() / "Downloads"

app = typer.Typer(no_args_is_help=True, help="Track, explore, and have fun with Xbox achievements.")
console = Console()


@app.callback()
def main() -> None:
    """Track, explore, and have fun with Xbox achievements."""
    move_data_folders()  # From the app's old name, the first time it runs.


def make_token_store() -> TokenStore:
    return KeyringTokenStore()


def make_settings_store() -> SettingsStore:
    return SettingsStore()


def make_hall_of_fame_store() -> HallOfFameStore:
    return HallOfFameStore()


@contextmanager
def _session() -> Iterator[XboxSession]:
    with make_http_client() as http:
        try:
            yield XboxSession(http, make_token_store())
        except AchievementHunterError as error:
            console.print(f"[red]{error}[/red]")
            raise typer.Exit(1) from None
        except httpx.HTTPError as error:
            console.print(f"[red]Network error: {error}[/red]")
            raise typer.Exit(1) from None


@contextmanager
def _xbox() -> Iterator[XboxClient]:
    with _session() as session:
        yield session.client()


@app.command()
def login() -> None:
    """Sign in with your Microsoft account (opens microsoft.com/link)."""
    with _session() as session:
        code = session.start_device_login()
        console.print(
            f"\nGo to [link]{code.verification_uri}[/link] and enter code: "
            f"[bold cyan]{code.user_code}[/bold cyan]\n"
        )
        webbrowser.open(code.verification_uri)
        with console.status("Waiting for you to finish signing in..."):
            session.complete_device_login(code)
        profile = session.client().profile()
    console.print(f"[green]Signed in as {profile.gamertag}.[/green]")


@app.command()
def logout() -> None:
    """Forget saved credentials."""
    make_token_store().clear()
    console.print("Signed out.")


@app.command("export-backup")
def export_backup(
    folder: Annotated[
        Path, typer.Option(help="Where to save it.", file_okay=False, dir_okay=True)
    ] = DOWNLOADS,
) -> None:
    """Save your settings and hall of fame as a backup file, for the browser version."""
    with _xbox() as xbox:
        profile = xbox.profile()
    now = datetime.now(UTC)
    entries = make_hall_of_fame_store().entries()
    backup = make_backup(make_settings_store().load(), entries, profile.xuid, profile.gamertag, now)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / backup_file_name(profile.gamertag, now)
    path.write_text(json.dumps(backup, indent=2))
    console.print(
        f"Saved your settings and {len(entries)} hall of fame "
        f"{'achievement' if len(entries) == 1 else 'achievements'} to [bold]{path}[/bold].\n"
        "In the browser version, open Settings and choose [bold]Restore from a backup[/bold]."
    )


@app.command()
def serve(
    port: Annotated[int, typer.Option(help="Port to listen on.")] = 8000,
    open_browser: Annotated[bool, typer.Option(help="Open the app in your browser.")] = True,
) -> None:
    """Run the web app at http://localhost:PORT."""
    url = f"http://localhost:{port}"
    console.print(f"Achievement World running at [link]{url}[/link] (Ctrl+C to stop)")
    if open_browser:
        threading.Timer(1.0, webbrowser.open, args=[url]).start()
    uvicorn.run(
        "achievement_world.web.app:create_default_app",
        factory=True,
        host=WEB_HOST,
        port=port,
        log_level="warning",
    )


@app.command()
def summary(
    limit: Annotated[int, typer.Option(help="Number of recent games to show.")] = 10,
) -> None:
    """Your gamerscore and recently played games."""
    with _xbox() as xbox:
        profile = xbox.profile()
        titles = xbox.title_history()

    mythics = sum(t.is_mythic for t in titles)
    console.print(
        f"\n[bold]{profile.gamertag}[/bold] — {profile.gamerscore:,} G · ★ {mythics} Mythic\n"
    )
    table = Table(title="Recently played")
    table.add_column("Game", min_width=20)
    table.add_column("Platform", no_wrap=True)
    table.add_column("Plays on", no_wrap=True)
    table.add_column("Achievements", justify="right")
    table.add_column("Gamerscore", justify="right")
    table.add_column("Progress", justify="right")
    table.add_column("Mythic")
    for title in titles[:limit]:
        table.add_row(
            title.name,
            "Xbox 360" if title.generation is Generation.XBOX_360 else "Xbox",
            title.play_on.label,
            _fraction(title.current_achievements, title.total_achievements),
            f"{title.current_gamerscore}/{title.total_gamerscore}",
            f"{title.progress_percentage:.0f}%",
            "[green]★ Mythic[/green]" if title.is_mythic else "",
        )
    console.print(table)


@app.command()
def game(
    name: Annotated[str, typer.Argument(help="Part of the game's name.")],
    show_secrets: Annotated[
        bool | None,
        typer.Option(
            "--show-secrets/--hide-secrets",
            help="Show locked secret achievements. Defaults to your web app setting.",
        ),
    ] = None,
    rarest: Annotated[bool, typer.Option("--rarest", help="Sort by rarity, rarest first.")] = False,
) -> None:
    """List achievements for a game you've played."""
    show = (
        make_settings_store().load().always_show_secrets if show_secrets is None else show_secrets
    )
    with _xbox() as xbox:
        title = _find_title(xbox.title_history(), name)
        achievements = xbox.achievements(title)

    achievements = sort_for_display(achievements)
    if rarest:
        # Stable sort: ties (and achievements without rarity data, last) keep display order.
        achievements.sort(key=lambda a: (a.unlocked_by_percent is None, a.unlocked_by_percent or 0))
    unlocked = [a for a in achievements if a.is_unlocked]
    console.print(
        f"\n[bold]{title.name}[/bold] — {len(unlocked)}/{len(achievements)} unlocked, "
        f"{sum(a.gamerscore for a in unlocked)}/{sum(a.gamerscore for a in achievements)} G\n"
    )
    table = Table()
    table.add_column("Status")
    table.add_column("Achievement")
    table.add_column("G", justify="right")
    table.add_column("Unlocked")
    table.add_column("Gamers unlocked", justify="right")
    for a in achievements:
        table.add_row(
            "[green]Unlocked[/green]" if a.is_unlocked else "[dim]Locked[/dim]",
            _achievement_label(a, show),
            str(a.gamerscore),
            a.unlocked_at.strftime("%d %b %Y") if a.unlocked_at else "",  # unknown or locked
            _rarity_label(a),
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


_RARITY_STYLES = {Rarity.RARE: "magenta", Rarity.ULTRA_RARE: "bold yellow"}


def _rarity_label(achievement: Achievement) -> str:
    """ "41.4%", or "4.1% Rare" / "0.35% Ultra rare" in colour."""
    if achievement.unlocked_by_percent is None or achievement.rarity is None:
        return ""
    percent = format_percent(achievement.unlocked_by_percent)
    style = _RARITY_STYLES.get(achievement.rarity)
    return f"[{style}]{percent} {achievement.rarity.label}[/{style}]" if style else percent


def _achievement_label(achievement: Achievement, show_secrets: bool) -> str:
    if achievement.is_locked_secret and not show_secrets:
        return "[dim]Secret achievement[/dim]"
    return f"{achievement.name}\n[dim]{achievement.description}[/dim]"
