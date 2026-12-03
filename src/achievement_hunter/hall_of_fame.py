"""The achievements the user is proudest of, saved as a small JSON file.

Each entry keeps a copy of the achievement's details, so the profile page can show the hall
of fame without asking Xbox for every game in it.
"""

import json
import logging
import threading
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from achievement_hunter.models import Achievement, TitleProgress

logger = logging.getLogger(__name__)

DEFAULT_HALL_OF_FAME_PATH = Path.home() / ".config" / "achievement-hunter" / "hall-of-fame.json"
HALL_OF_FAME_SLOTS = 50  # a generous cap; the row on the profile page scrolls


class HallOfFameFullError(Exception):
    pass


@dataclass(frozen=True, slots=True)
class HallOfFameEntry:
    title_id: str
    title_name: str
    achievement: Achievement

    @property
    def key(self) -> tuple[str, str]:
        return (self.title_id, self.achievement.id)

    def to_json(self) -> dict[str, Any]:
        a = self.achievement
        return {
            "title_id": self.title_id,
            "title_name": self.title_name,
            "achievement_id": a.id,
            "name": a.name,
            "description": a.description,
            "gamerscore": a.gamerscore,
            "unlocked_at": a.unlocked_at.isoformat() if a.unlocked_at else None,
            "is_secret": a.is_secret,
            "icon_url": a.icon_url,
            "unlocked_by_percent": a.unlocked_by_percent,
        }

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> "HallOfFameEntry":
        unlocked_at = data.get("unlocked_at")
        percent = data.get("unlocked_by_percent")
        return cls(
            title_id=str(data["title_id"]),
            title_name=str(data["title_name"]),
            achievement=Achievement(
                id=str(data["achievement_id"]),
                name=str(data["name"]),
                description=str(data.get("description") or ""),
                gamerscore=int(data.get("gamerscore") or 0),
                is_unlocked=True,  # only unlocked achievements can be added
                unlocked_at=datetime.fromisoformat(unlocked_at) if unlocked_at else None,
                is_secret=bool(data.get("is_secret")),
                icon_url=data.get("icon_url") or None,
                unlocked_by_percent=float(percent) if percent is not None else None,
            ),
        )


class HallOfFameStore:
    """Loads and saves the hall of fame. With no path, it lives in memory only (tests)."""

    def __init__(
        self, path: Path | None = DEFAULT_HALL_OF_FAME_PATH, slots: int = HALL_OF_FAME_SLOTS
    ) -> None:
        self._path = path
        self.slots = slots
        self._lock = threading.Lock()
        self._entries = self._read()

    def entries(self) -> list[HallOfFameEntry]:
        with self._lock:
            return list(self._entries)

    def keys(self) -> set[tuple[str, str]]:
        with self._lock:
            return {e.key for e in self._entries}

    def add(self, title: TitleProgress, achievement: Achievement) -> None:
        """Add an unlocked achievement at the end. Adding one that's already in is a no-op."""
        entry = HallOfFameEntry(title.title_id, title.name, achievement)
        with self._lock:
            if any(e.key == entry.key for e in self._entries):
                return
            if len(self._entries) >= self.slots:
                raise HallOfFameFullError(
                    f"Your hall of fame is full ({self.slots} achievements). Remove one first."
                )
            self._entries.append(entry)
            self._write()

    def remove(self, title_id: str, achievement_id: str) -> None:
        with self._lock:
            self._entries = [e for e in self._entries if e.key != (title_id, achievement_id)]
            self._write()

    def _write(self) -> None:
        if self._path is None:
            return
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps([e.to_json() for e in self._entries], indent=2))
        tmp.replace(self._path)

    def _read(self) -> list[HallOfFameEntry]:
        if self._path is None:
            return []
        try:
            data = json.loads(self._path.read_text())
        except FileNotFoundError:
            return []
        except (OSError, ValueError):
            logger.warning("Ignoring unreadable hall of fame file %s", self._path, exc_info=True)
            return []
        if not isinstance(data, list):
            return []
        entries = []
        for item in data:
            # Skip any entry that's been mangled rather than losing the whole hall of fame.
            try:
                entries.append(HallOfFameEntry.from_json(item))
            except (KeyError, TypeError, ValueError, AttributeError):
                logger.warning("Skipping unreadable hall of fame entry %r", item)
        return entries[: self.slots]
