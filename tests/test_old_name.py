from pathlib import Path

from typer.testing import CliRunner

from achievement_world.cli import app
from achievement_world.old_name import move_data_folders


def make(folder: Path, name: str, text: str) -> None:
    folder.mkdir(parents=True)
    (folder / name).write_text(text)


def test_old_folders_move_to_the_new_name(tmp_path: Path) -> None:
    make(tmp_path / ".config" / "achievement-hunter", "settings.json", "{}")
    make(tmp_path / ".cache" / "achievement-hunter", "screenshots.json", "[]")
    assert move_data_folders(tmp_path) == [
        tmp_path / ".config" / "achievement-world",
        tmp_path / ".cache" / "achievement-world",
    ]
    assert (tmp_path / ".config" / "achievement-world" / "settings.json").read_text() == "{}"
    assert (tmp_path / ".cache" / "achievement-world" / "screenshots.json").read_text() == "[]"
    assert not (tmp_path / ".config" / "achievement-hunter").exists()


def test_existing_new_folders_are_left_alone(tmp_path: Path) -> None:
    make(tmp_path / ".config" / "achievement-hunter", "settings.json", "old")
    make(tmp_path / ".config" / "achievement-world", "settings.json", "new")
    assert move_data_folders(tmp_path) == []
    assert (tmp_path / ".config" / "achievement-world" / "settings.json").read_text() == "new"
    assert (tmp_path / ".config" / "achievement-hunter" / "settings.json").read_text() == "old"


def test_nothing_to_move(tmp_path: Path) -> None:
    assert move_data_folders(tmp_path) == []


def test_any_command_moves_the_folders_first() -> None:
    home = Path.home()  # the tests' own home folder (see conftest)
    make(home / ".config" / "achievement-hunter", "settings.json", "{}")
    CliRunner().invoke(app, ["logout"])
    assert (home / ".config" / "achievement-world" / "settings.json").exists()
