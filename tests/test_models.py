from datetime import UTC, datetime

from achievement_hunter.models import Achievement, sort_for_display


def achievement(id_: str, unlocked_at: datetime | None, *, unlocked: bool) -> Achievement:
    return Achievement(id_, id_, "", 10, unlocked, unlocked_at, False)


def test_sort_for_display() -> None:
    old = achievement("old", datetime(2010, 1, 1, tzinfo=UTC), unlocked=True)
    new = achievement("new", datetime(2024, 1, 1, tzinfo=UTC), unlocked=True)
    unknown = achievement("unknown", None, unlocked=True)
    locked_a = achievement("locked_a", None, unlocked=False)
    locked_b = achievement("locked_b", None, unlocked=False)

    ordered = sort_for_display([locked_a, old, unknown, locked_b, new])

    assert [a.id for a in ordered] == ["new", "old", "unknown", "locked_a", "locked_b"]
