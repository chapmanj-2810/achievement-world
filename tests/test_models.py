from datetime import UTC, datetime

import pytest

from achievement_hunter.models import (
    Achievement,
    Generation,
    PlayOn,
    TitleProgress,
    sort_for_display,
)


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


@pytest.mark.parametrize(
    ("devices", "expected"),
    [
        (("Xbox360", "XboxOne", "XboxSeries"), PlayOn.SERIES),  # backward compatible 360 game
        (("XboxOne",), PlayOn.SERIES),  # Xbox One games run on Series X|S
        (("PC", "XboxSeries"), PlayOn.SERIES),
        (("Xbox360",), PlayOn.XBOX_360),
        (("PC", "Mobile"), PlayOn.PC),
        ((), PlayOn.UNKNOWN),
    ],
)
def test_play_on_from_devices(devices: tuple[str, ...], expected: PlayOn) -> None:
    assert PlayOn.from_devices(devices) is expected


@pytest.mark.parametrize(
    ("generation", "devices", "expected"),
    [
        (Generation.XBOX_360, ("Xbox360", "XboxOne", "XboxSeries"), True),
        (Generation.XBOX_360, ("Xbox360",), False),
        (Generation.MODERN, ("XboxOne", "XboxSeries"), False),  # native, not back-compat
    ],
)
def test_is_backward_compatible(
    generation: Generation, devices: tuple[str, ...], expected: bool
) -> None:
    title = TitleProgress("1", "Game", generation, 0, 0, 0, 0, 0.0, None, devices=devices)
    assert title.is_backward_compatible is expected
