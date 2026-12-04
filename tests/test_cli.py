import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

import pytest
from typer.testing import CliRunner

from achievement_world import cli
from achievement_world.errors import AchievementHunterError
from achievement_world.hall_of_fame import HallOfFameStore
from achievement_world.models import Achievement, Generation, Profile, TitleProgress
from achievement_world.settings import Settings, SettingsStore
from tests.conftest import MemoryTokenStore

runner = CliRunner()


def make_title(name: str) -> TitleProgress:
    return TitleProgress(
        title_id=name,
        name=name,
        generation=Generation.MODERN,
        current_achievements=0,
        total_achievements=0,
        current_gamerscore=0,
        total_gamerscore=0,
        progress_percentage=0,
        last_played=None,
    )


TITLES = [make_title("Halo 3"), make_title("Halo 3: ODST"), make_title("Forza Horizon 5")]


@pytest.fixture(autouse=True)
def empty_store(monkeypatch: pytest.MonkeyPatch) -> MemoryTokenStore:
    store = MemoryTokenStore()
    monkeypatch.setattr(cli, "make_token_store", lambda: store)
    return store


@pytest.fixture(autouse=True)
def settings(monkeypatch: pytest.MonkeyPatch) -> SettingsStore:
    store = SettingsStore(path=None)  # never read the real settings file
    monkeypatch.setattr(cli, "make_settings_store", lambda: store)
    return store


def test_summary_when_signed_out_tells_user_to_log_in() -> None:
    result = runner.invoke(cli.app, ["summary"])
    assert result.exit_code == 1
    assert "achievement-world login" in result.output


def test_logout() -> None:
    result = runner.invoke(cli.app, ["logout"])
    assert result.exit_code == 0
    assert "Signed out" in result.output


@pytest.mark.parametrize(
    ("query", "expected"),
    [("forza", "Forza Horizon 5"), ("HALO 3", "Halo 3"), ("odst", "Halo 3: ODST")],
)
def test_find_title(query: str, expected: str) -> None:
    assert cli._find_title(TITLES, query).name == expected


@pytest.mark.parametrize(("query", "message"), [("halo", "several games"), ("zelda", "No game")])
def test_find_title_errors(query: str, message: str) -> None:
    with pytest.raises(AchievementHunterError, match=message):
        cli._find_title(TITLES, query)


class FakeXbox:
    def profile(self) -> Profile:
        return Profile(xuid="1", gamertag="Tester", gamerscore=65900)

    def title_history(self) -> list[TitleProgress]:
        return TITLES

    def achievements(self, title: TitleProgress) -> list[Achievement]:
        return [
            Achievement(
                "1",
                "Finish the fight",
                "Beat the game",
                50,
                False,
                None,
                False,
                unlocked_by_percent=4.12,
            ),
            Achievement("2", "Hidden", "Shh", 10, False, None, True, unlocked_by_percent=0.35),
            Achievement(
                "3",
                "First steps",
                "Start",
                5,
                True,
                datetime(2024, 3, 1, tzinfo=UTC),
                False,
                unlocked_by_percent=41.43,
            ),
        ]


@pytest.fixture
def fake_xbox(monkeypatch: pytest.MonkeyPatch) -> None:
    @contextmanager
    def fake() -> Iterator[FakeXbox]:
        yield FakeXbox()

    monkeypatch.setattr(cli, "_xbox", fake)


@pytest.mark.usefixtures("fake_xbox")
def test_summary() -> None:
    result = runner.invoke(cli.app, ["summary", "--limit", "2"])
    assert result.exit_code == 0, result.output
    assert "65,900 G" in result.output
    assert "Halo 3: ODST" in result.output
    assert "Forza" not in result.output
    assert "Plays on" in result.output


@pytest.mark.usefixtures("fake_xbox")
def test_game_lists_unlocked_first_and_hides_secrets() -> None:
    result = runner.invoke(cli.app, ["game", "forza"])
    assert result.exit_code == 0, result.output
    assert "1/3 unlocked, 5/65 G" in result.output
    assert result.output.index("First steps") < result.output.index("Finish the fight")
    assert "Secret achievement" in result.output
    assert "Shh" not in result.output


@pytest.mark.usefixtures("fake_xbox")
def test_game_shows_secrets_when_asked() -> None:
    result = runner.invoke(cli.app, ["game", "forza", "--show-secrets"])
    assert result.exit_code == 0, result.output
    assert "Shh" in result.output


@pytest.mark.usefixtures("fake_xbox")
def test_game_follows_the_always_show_secrets_setting(settings: SettingsStore) -> None:
    settings.save(Settings(always_show_secrets=True))
    assert "Shh" in runner.invoke(cli.app, ["game", "forza"]).output
    assert "Shh" not in runner.invoke(cli.app, ["game", "forza", "--hide-secrets"]).output


@pytest.mark.usefixtures("fake_xbox")
def test_game_shows_how_many_gamers_unlocked_each() -> None:
    result = runner.invoke(cli.app, ["game", "forza"], env={"COLUMNS": "200"})
    assert result.exit_code == 0, result.output
    assert "41.4%" in result.output
    assert "4.1% Rare" in result.output
    assert "0.35% Ultra rare" in result.output


@pytest.mark.usefixtures("fake_xbox")
def test_game_sorted_rarest_first() -> None:
    result = runner.invoke(cli.app, ["game", "forza", "--rarest"], env={"COLUMNS": "200"})
    assert result.exit_code == 0, result.output
    out = result.output
    assert out.index("Ultra rare") < out.index("Finish the fight") < out.index("First steps")


@pytest.mark.usefixtures("fake_xbox")
def test_export_backup(
    tmp_path: Path, settings: SettingsStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.save(Settings(always_show_secrets=True, first_xbox="2007-10"))
    hall = HallOfFameStore(path=None)
    hall.add(
        TITLES[0],
        Achievement("7", "Legend", "Beat it on Legendary", 50, True, None, False, None, 0.4),
    )
    monkeypatch.setattr(cli, "make_hall_of_fame_store", lambda: hall)
    result = runner.invoke(cli.app, ["export-backup", "--folder", str(tmp_path)])
    assert result.exit_code == 0, result.output
    assert "1 hall of fame achievement" in result.output
    [path] = tmp_path.iterdir()
    assert path.name.startswith("achievement-world-backup-Tester-")
    backup = json.loads(path.read_text())
    assert backup["xuid"] == "1"
    assert backup["settings"] == {"alwaysShowSecrets": True, "firstXbox": "2007-10"}
    assert [e["achievement"]["name"] for e in backup["hallOfFame"]] == ["Legend"]


def test_export_backup_needs_sign_in(tmp_path: Path) -> None:
    result = runner.invoke(cli.app, ["export-backup", "--folder", str(tmp_path)])
    assert result.exit_code == 1
    assert list(tmp_path.iterdir()) == []
