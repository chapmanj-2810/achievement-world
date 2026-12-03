"""Your gamerscore and achievement count over time, including unlocks Xbox has no date for.

Xbox 360 achievements unlocked offline have a placeholder date, so their real time is
unknown. But each game's unlocks come back in the order they happened, newest first,
with the undated ones in their true places. So an undated unlock happened:

- no later than the dated unlock listed before it (or when the game was last played),
- no earlier than the dated unlock listed after it (or when you got your first Xbox).

That gives each unlock a window of possible dates. Counting every unlock at the start
of its window gives the highest possible running total on each day; counting every one
at the end gives the lowest. The real history lies between the two.

Games whose dated unlocks aren't newest first (not seen on any real account, but the
data is Xbox's) fall back to the widest window: first Xbox to last played.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from achievement_hunter.models import Achievement, TitleProgress

_MONTH = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


@dataclass(frozen=True, slots=True)
class Unlock:
    """One unlock and the window it happened in (earliest == latest when Xbox knows).

    An undated unlock's window can also close up, between two unlocks at the same moment,
    so whether Xbox gave a date is kept separately.
    """

    earliest: datetime
    latest: datetime
    gamerscore: int
    is_dated: bool = True


@dataclass(frozen=True, slots=True)
class Point:
    """Running totals just after `at`: the highest and lowest they could have been."""

    at: datetime
    gamerscore_high: int
    gamerscore_low: int
    achievements_high: int
    achievements_low: int


@dataclass(frozen=True, slots=True)
class YearEnd:
    year: int
    gamerscore_high: int
    gamerscore_low: int
    achievements_high: int
    achievements_low: int


@dataclass(frozen=True, slots=True)
class Timeline:
    points: list[Point]
    undated: int  # unlocks Xbox has no date for
    undated_gamerscore: int
    start: datetime  # the earliest any unlock could have happened

    def year_ends(self) -> list[YearEnd]:
        """Totals at the end of each year from the first possible unlock to the last."""
        if not self.points:
            return []
        ends: list[YearEnd] = []
        index = 0
        current: Point | None = None
        for year in range(self.start.year, self.points[-1].at.year + 1):
            while index < len(self.points) and self.points[index].at.year <= year:
                current = self.points[index]
                index += 1
            if current is None:  # nothing could have been unlocked yet
                ends.append(YearEnd(year, 0, 0, 0, 0))
            else:
                ends.append(
                    YearEnd(
                        year,
                        current.gamerscore_high,
                        current.gamerscore_low,
                        current.achievements_high,
                        current.achievements_low,
                    )
                )
        return ends


def parse_month(value: str) -> datetime | None:
    """The start of a "YYYY-MM" month, or None if it isn't one."""
    found = _MONTH.match(value.strip())
    if not found:
        return None
    return datetime(int(found[1]), int(found[2]), 1, tzinfo=UTC)


def unlock_windows(
    games: Iterable[tuple[TitleProgress, Sequence[Achievement]]],
    first_xbox: datetime | None,
    now: datetime,
) -> list[Unlock]:
    """Every unlock with its window. Each game's achievements must be in Xbox's
    unlock order (newest first); locked ones are ignored."""
    unlocked = [(t, [a for a in achs if a.is_unlocked]) for t, achs in games]
    dated = [a.unlocked_at for _, achs in unlocked for a in achs if a.unlocked_at]
    floor = first_xbox or (min(dated) if dated else now)
    unlocks: list[Unlock] = []
    for title, achievements in unlocked:
        unlocks.extend(_game_windows(title, achievements, floor, now))
    return unlocks


def _game_windows(
    title: TitleProgress, achievements: list[Achievement], floor: datetime, now: datetime
) -> Iterable[Unlock]:
    times = [a.unlocked_at for a in achievements]
    known = [t for t in times if t]
    ceiling = max([title.last_played or now, *known])
    in_order = known == sorted(known, reverse=True)
    for i, achievement in enumerate(achievements):
        at = achievement.unlocked_at
        if at:
            yield Unlock(at, at, achievement.gamerscore)
            continue
        latest, earliest = ceiling, floor
        if in_order:
            latest = next((t for t in reversed(times[:i]) if t), ceiling)
            earliest = next((t for t in times[i + 1 :] if t), floor)
        # A "first Xbox" date after a dated unlock can't be right; trust Xbox's date.
        yield Unlock(
            min(max(earliest, floor), latest), latest, achievement.gamerscore, is_dated=False
        )


def build_timeline(unlocks: Sequence[Unlock]) -> Timeline:
    """Running totals at every moment either edge of the band changes."""
    high: dict[datetime, list[int]] = {}  # time -> [gamerscore, achievements] added
    low: dict[datetime, list[int]] = {}
    for u in unlocks:
        for edge, at in ((high, u.earliest), (low, u.latest)):
            added = edge.setdefault(at, [0, 0])
            added[0] += u.gamerscore
            added[1] += 1
    points: list[Point] = []
    totals = [0, 0, 0, 0]  # gamerscore high, low, achievements high, low
    for at in sorted(high.keys() | low.keys()):
        h, lo = high.get(at, [0, 0]), low.get(at, [0, 0])
        totals = [totals[0] + h[0], totals[1] + lo[0], totals[2] + h[1], totals[3] + lo[1]]
        points.append(Point(at, *totals))
    undated = [u for u in unlocks if not u.is_dated]
    return Timeline(
        points,
        undated=len(undated),
        undated_gamerscore=sum(u.gamerscore for u in undated),
        start=min((u.earliest for u in unlocks), default=datetime.now(UTC)),
    )


def month_input(value: datetime | None) -> str:
    """A datetime as an <input type="month"> value ("2007-10"), or ""."""
    return f"{value.year:04d}-{value.month:02d}" if value else ""
