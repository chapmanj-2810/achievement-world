from datetime import UTC, datetime

from achievement_world.backup import backup_file_name, make_backup
from achievement_world.hall_of_fame import HallOfFameEntry
from achievement_world.models import Achievement
from achievement_world.settings import Settings

NOW = datetime(2026, 12, 4, 9, 30, tzinfo=UTC)


def test_backup_uses_the_browser_versions_names() -> None:
    dated = Achievement(
        "1",
        "Legend",
        "Beat it",
        50,
        True,
        datetime(2012, 3, 23, tzinfo=UTC),
        False,
        "https://images-eds-ssl.xboxlive.com/x",
        0.4,
    )
    undated = Achievement("2", "Rookie", "Start", 10, True, None, True)
    backup = make_backup(
        Settings(always_show_secrets=False, first_xbox="2007-10"),
        [HallOfFameEntry("11", "Halo 3", dated), HallOfFameEntry("12", "NASCAR 09", undated)],
        "2535",
        "Tester",
        NOW,
    )
    assert backup == {
        "format": "achievement-world-backup",
        "version": 1,
        "exportedAt": "2026-12-04T09:30:00Z",
        "xuid": "2535",
        "gamertag": "Tester",
        "settings": {"alwaysShowSecrets": False, "firstXbox": "2007-10"},
        "hallOfFame": [
            {
                "titleId": "11",
                "titleName": "Halo 3",
                "achievement": {
                    "id": "1",
                    "name": "Legend",
                    "description": "Beat it",
                    "gamerscore": 50,
                    "isUnlocked": True,
                    "isSecret": False,
                    "unlockedAt": "2012-03-23T00:00:00Z",
                    "iconUrl": "https://images-eds-ssl.xboxlive.com/x",
                    "unlockedByPercent": 0.4,
                },
            },
            {
                "titleId": "12",
                "titleName": "NASCAR 09",
                "achievement": {
                    "id": "2",
                    "name": "Rookie",
                    "description": "Start",
                    "gamerscore": 10,
                    "isUnlocked": True,
                    "isSecret": True,
                },
            },
        ],
    }


def test_backup_file_name() -> None:
    assert (
        backup_file_name("Major Nelson", NOW)
        == "achievement-world-backup-Major-Nelson-2026-12-04.json"
    )
    assert backup_file_name("", NOW) == "achievement-world-backup-xbox-2026-12-04.json"
