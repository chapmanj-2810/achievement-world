"""A backup file of your settings and hall of fame, for moving them to the browser version.

The browser version keeps these on each device, and restores them from this same file
(see browser/src/backup.ts). Names follow the browser version's, not this app's.
"""

from datetime import datetime
from typing import Any

from achievement_world.hall_of_fame import HallOfFameEntry
from achievement_world.settings import Settings

BACKUP_FORMAT = "achievement-world-backup"
BACKUP_VERSION = 1


def _entry(entry: HallOfFameEntry) -> dict[str, Any]:
    a = entry.achievement
    achievement: dict[str, Any] = {
        "id": a.id,
        "name": a.name,
        "description": a.description,
        "gamerscore": a.gamerscore,
        "isUnlocked": True,
        "isSecret": a.is_secret,
    }
    # Missing ones are left out, as the browser version does.
    if a.unlocked_at:
        achievement["unlockedAt"] = a.unlocked_at.isoformat().replace("+00:00", "Z")
    if a.icon_url:
        achievement["iconUrl"] = a.icon_url
    if a.unlocked_by_percent is not None:
        achievement["unlockedByPercent"] = a.unlocked_by_percent
    return {"titleId": entry.title_id, "titleName": entry.title_name, "achievement": achievement}


def make_backup(
    settings: Settings,
    entries: list[HallOfFameEntry],
    xuid: str,
    gamertag: str,
    now: datetime,
) -> dict[str, Any]:
    return {
        "format": BACKUP_FORMAT,
        "version": BACKUP_VERSION,
        "exportedAt": now.isoformat().replace("+00:00", "Z"),
        "xuid": xuid,
        "gamertag": gamertag,
        "settings": {
            "alwaysShowSecrets": settings.always_show_secrets,
            "firstXbox": settings.first_xbox,
        },
        "hallOfFame": [_entry(e) for e in entries],
    }


def backup_file_name(gamertag: str, now: datetime) -> str:
    safe = "".join(c if c.isalnum() else "-" for c in gamertag).strip("-") or "xbox"
    return f"achievement-world-backup-{safe}-{now:%Y-%m-%d}.json"
