"""User preferences, saved as a small JSON file so they survive restarts."""

import json
import logging
import threading
from dataclasses import asdict, dataclass, fields
from pathlib import Path

logger = logging.getLogger(__name__)

DEFAULT_SETTINGS_PATH = Path.home() / ".config" / "achievement-hunter" / "settings.json"


@dataclass(frozen=True, slots=True)
class Settings:
    always_show_secrets: bool = False  # otherwise locked secrets are hidden until clicked
    # "YYYY-MM", or "" if not given. Undated unlocks can't be earlier than this; without
    # it, the earliest dated unlock stands in.
    first_xbox: str = ""


class SettingsStore:
    """Loads and saves `Settings`. With no path, settings live in memory only (tests)."""

    def __init__(self, path: Path | None = DEFAULT_SETTINGS_PATH) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._settings = self._read()

    def load(self) -> Settings:
        with self._lock:
            return self._settings

    def save(self, settings: Settings) -> None:
        with self._lock:
            self._settings = settings
            if self._path is None:
                return
            self._path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._path.with_suffix(".tmp")
            tmp.write_text(json.dumps(asdict(settings), indent=2, sort_keys=True))
            tmp.replace(self._path)

    def _read(self) -> Settings:
        if self._path is None:
            return Settings()
        try:
            data = json.loads(self._path.read_text())
        except FileNotFoundError:
            return Settings()
        except (OSError, ValueError):
            logger.warning("Ignoring unreadable settings file %s", self._path, exc_info=True)
            return Settings()
        if not isinstance(data, dict):
            return Settings()
        # Keep only known settings of the right type, so an old or hand-edited file
        # can't break the app.
        defaults = Settings()
        known = {
            f.name: data[f.name]
            for f in fields(Settings)
            if isinstance(data.get(f.name), type(getattr(defaults, f.name)))
        }
        return Settings(**known)
