"""Carrying saved data over from the app's old name, Achievement Hunter."""

from pathlib import Path

OLD_NAME = "achievement-hunter"
NEW_NAME = "achievement-world"


def move_data_folders(home: Path | None = None) -> list[Path]:
    """Rename ~/.config/achievement-hunter and ~/.cache/achievement-hunter to the new name,
    unless the new ones already exist. Returns the folders moved."""
    home = home or Path.home()
    moved = []
    for kind in (".config", ".cache"):
        old, new = home / kind / OLD_NAME, home / kind / NEW_NAME
        if old.is_dir() and not new.exists():
            old.rename(new)
            moved.append(new)
    return moved
