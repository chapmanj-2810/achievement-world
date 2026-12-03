"""Your progress over time (gamerscore, achievements, games, completions and Mythic games),
including unlocks Xbox has no date for.

Xbox 360 achievements unlocked offline have a placeholder date, so their real time is
unknown. But each game's unlocks come back in the order they happened, newest first,
with the undated ones in their true places. So an undated unlock happened:

- no later than the dated unlock listed before it (or when the game was last played),
- no earlier than the dated unlock listed after it (or when you got your first Xbox).

That gives each unlock a window of possible dates. Counting every unlock at the start
of its window gives the highest possible running total on each day; counting every one
at the end gives the lowest. The real history lies between the two.

Per-game measures follow from their unlocks: a game was started at its first unlock and
completed at its last. Mythic is looser: it means every base-game achievement is unlocked,
but Xbox doesn't say which achievements are base game and which are DLC, so a game could
have become Mythic at any time from its first unlock to its last.

Games whose dated unlocks aren't newest first (not seen on any real account, but the
data is Xbox's) fall back to the widest window: first Xbox to last played.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum

from achievement_hunter.models import Achievement, TitleProgress

_MONTH = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")


class Measure(StrEnum):
    GAMERSCORE = "gamerscore"
    ACHIEVEMENTS = "achievements"
    GAMES = "games"
    COMPLETIONS = "completions"
    MYTHICS = "mythics"

    @property
    def label(self) -> str:
        return _LABELS[self]


_LABELS = {
    Measure.GAMERSCORE: "Gamerscore",
    Measure.ACHIEVEMENTS: "Achievements",
    Measure.GAMES: "Games played",
    Measure.COMPLETIONS: "Games completed",
    Measure.MYTHICS: "Mythic games",
}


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
class GameUnlocks:
    title: TitleProgress
    unlocks: list[Unlock]


@dataclass(frozen=True, slots=True)
class Event:
    """Something that added `amount` to a total, sometime between earliest and latest."""

    earliest: datetime
    latest: datetime
    amount: int = 1


@dataclass(frozen=True, slots=True)
class Total:
    """A running total just after `at`: the highest and lowest it could have been."""

    at: datetime
    high: int
    low: int


@dataclass(frozen=True, slots=True)
class YearEnd:
    year: int
    totals: dict[Measure, tuple[int, int]]  # (high, low) at the end of the year


@dataclass(frozen=True, slots=True)
class Timeline:
    series: dict[Measure, list[Total]]
    undated: int  # unlocks Xbox has no date for
    undated_gamerscore: int
    start: datetime  # the earliest any unlock could have happened

    @property
    def is_empty(self) -> bool:
        return not self.series[Measure.GAMERSCORE]

    def year_ends(self) -> list[YearEnd]:
        """Totals at the end of each year from the first possible unlock to the last."""
        if self.is_empty:
            return []
        last = max(totals[-1].at.year for totals in self.series.values() if totals)
        return [
            YearEnd(year, {m: _at_year_end(totals, year) for m, totals in self.series.items()})
            for year in range(self.start.year, last + 1)
        ]


def _at_year_end(totals: list[Total], year: int) -> tuple[int, int]:
    reached = [t for t in totals if t.at.year <= year]
    return (reached[-1].high, reached[-1].low) if reached else (0, 0)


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
) -> list[GameUnlocks]:
    """Every game's unlocks with their windows. Each game's achievements must be in
    Xbox's unlock order (newest first); locked ones are ignored."""
    unlocked = [(t, [a for a in achs if a.is_unlocked]) for t, achs in games]
    dated = [a.unlocked_at for _, achs in unlocked for a in achs if a.unlocked_at]
    floor = first_xbox or (min(dated) if dated else now)
    return [
        GameUnlocks(title, list(_game_windows(title, achievements, floor, now)))
        for title, achievements in unlocked
    ]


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


def measure_events(games: Sequence[GameUnlocks]) -> dict[Measure, list[Event]]:
    events: dict[Measure, list[Event]] = {m: [] for m in Measure}
    for game in games:
        unlocks = game.unlocks
        if not unlocks:
            continue
        for u in unlocks:
            events[Measure.GAMERSCORE].append(Event(u.earliest, u.latest, u.gamerscore))
            events[Measure.ACHIEVEMENTS].append(Event(u.earliest, u.latest))
        first = Event(min(u.earliest for u in unlocks), min(u.latest for u in unlocks))
        last = Event(max(u.earliest for u in unlocks), max(u.latest for u in unlocks))
        events[Measure.GAMES].append(first)
        if game.title.is_completed:
            events[Measure.COMPLETIONS].append(last)
        if game.title.is_mythic:
            events[Measure.MYTHICS].append(Event(first.earliest, last.latest))
    return events


def running_totals(events: Sequence[Event]) -> list[Total]:
    """The totals at every moment either edge of the band changes."""
    high: dict[datetime, int] = {}
    low: dict[datetime, int] = {}
    for e in events:
        high[e.earliest] = high.get(e.earliest, 0) + e.amount
        low[e.latest] = low.get(e.latest, 0) + e.amount
    totals: list[Total] = []
    high_total = low_total = 0
    for at in sorted(high.keys() | low.keys()):
        high_total += high.get(at, 0)
        low_total += low.get(at, 0)
        totals.append(Total(at, high_total, low_total))
    return totals


def build_timeline(games: Sequence[GameUnlocks]) -> Timeline:
    unlocks = [u for g in games for u in g.unlocks]
    undated = [u for u in unlocks if not u.is_dated]
    return Timeline(
        {m: running_totals(events) for m, events in measure_events(games).items()},
        undated=len(undated),
        undated_gamerscore=sum(u.gamerscore for u in undated),
        start=min((u.earliest for u in unlocks), default=datetime.now(UTC)),
    )


def month_input(value: datetime | None) -> str:
    """A datetime as an <input type="month"> value ("2007-10"), or ""."""
    return f"{value.year:04d}-{value.month:02d}" if value else ""
