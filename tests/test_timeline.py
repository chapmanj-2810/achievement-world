from datetime import UTC, datetime

import pytest

from achievement_hunter.models import Achievement, Generation, TitleProgress
from achievement_hunter.timeline import (
    Event,
    GameUnlocks,
    Measure,
    Total,
    Unlock,
    build_timeline,
    month_input,
    parse_month,
    running_totals,
    unlock_windows,
)


def day(year: int, month: int, d: int = 1) -> datetime:
    return datetime(year, month, d, tzinfo=UTC)


NOW = day(2026, 12, 3)
FIRST_XBOX = day(2007, 10)
LAST_PLAYED = day(2013, 1)


def game(
    last_played: datetime | None = LAST_PLAYED, *, completed: bool = False, mythic: bool = False
) -> TitleProgress:
    return TitleProgress(
        title_id="1",
        name="Game",
        generation=Generation.XBOX_360,
        current_achievements=0,
        total_achievements=0,
        current_gamerscore=100 if completed else 0,
        total_gamerscore=100,
        progress_percentage=0,
        last_played=last_played,
        is_mythic=mythic,
    )


def ach(at: datetime | None, gamerscore: int = 10, unlocked: bool = True) -> Achievement:
    return Achievement(
        id=str(id(at)),
        name="A",
        description="",
        gamerscore=gamerscore,
        is_unlocked=unlocked,
        unlocked_at=at,
        is_secret=False,
    )


def windows(
    *achievements: Achievement, last_played: datetime | None = LAST_PLAYED
) -> list[tuple[datetime, datetime]]:
    [result] = unlock_windows([(game(last_played), achievements)], FIRST_XBOX, NOW)
    return [(u.earliest, u.latest) for u in result.unlocks]


def test_dated_unlocks_are_exact() -> None:
    assert windows(ach(day(2012, 3, 23))) == [(day(2012, 3, 23), day(2012, 3, 23))]


def test_undated_between_two_dated_is_bounded_by_them() -> None:
    # Newest first, as Xbox lists them: the undated one came between the other two.
    result = windows(ach(day(2012, 3, 23)), ach(None), ach(day(2012, 3, 22)))
    assert result[1] == (day(2012, 3, 22), day(2012, 3, 23))


def test_undated_older_than_every_dated_starts_at_first_xbox() -> None:
    result = windows(ach(day(2012, 4, 28)), ach(None), ach(None))
    assert result[1:] == [(FIRST_XBOX, day(2012, 4, 28))] * 2


def test_undated_newer_than_every_dated_ends_when_last_played() -> None:
    result = windows(ach(None), ach(day(2010, 12, 11)))
    assert result[0] == (day(2010, 12, 11), day(2013, 1))


def test_game_with_no_dates_spans_first_xbox_to_last_played() -> None:
    assert windows(ach(None), last_played=day(2012, 12, 1)) == [(FIRST_XBOX, day(2012, 12, 1))]


def test_never_played_date_falls_back_to_now() -> None:
    assert windows(ach(None), last_played=None) == [(FIRST_XBOX, NOW)]


def test_last_played_before_a_dated_unlock_is_ignored() -> None:
    # Xbox's "last played" can lag; an unlock after it proves the game was played later.
    result = windows(ach(None), ach(day(2014, 5)), last_played=day(2013, 1))
    assert result[0] == (day(2014, 5), day(2014, 5))


def test_undated_between_two_unlocks_at_the_same_moment_still_counts_as_undated() -> None:
    same = day(2026, 2, 20)
    games = unlock_windows([(game(), [ach(same), ach(None), ach(same)])], FIRST_XBOX, NOW)
    assert (games[0].unlocks[1].earliest, games[0].unlocks[1].latest) == (same, same)
    assert build_timeline(games).undated == 1


def test_out_of_order_list_falls_back_to_the_widest_window() -> None:
    result = windows(ach(day(2011, 1)), ach(None), ach(day(2012, 1)))
    assert result[1] == (FIRST_XBOX, day(2013, 1))


def test_first_xbox_after_a_dated_unlock_gives_way_to_xbox() -> None:
    [result] = unlock_windows([(game(), [ach(day(2008, 5)), ach(None)])], day(2009, 1), NOW)
    assert (result.unlocks[1].earliest, result.unlocks[1].latest) == (day(2008, 5), day(2008, 5))


def test_without_first_xbox_the_earliest_dated_unlock_is_the_floor() -> None:
    games = [
        (game(), [ach(day(2012, 4)), ach(None)]),
        (game(), [ach(day(2010, 10))]),
    ]
    first, _ = unlock_windows(games, None, NOW)
    assert (first.unlocks[1].earliest, first.unlocks[1].latest) == (day(2010, 10), day(2012, 4))


def test_locked_achievements_are_ignored() -> None:
    assert windows(ach(day(2012, 1)), ach(None, unlocked=False)) == [(day(2012, 1), day(2012, 1))]


def test_running_totals_have_a_high_and_low_edge() -> None:
    events = [Event(day(2010, 1), day(2010, 1), 10), Event(day(2009, 1), day(2011, 1), 20)]
    assert running_totals(events) == [
        Total(day(2009, 1), 20, 0),
        Total(day(2010, 1), 30, 10),
        Total(day(2011, 1), 30, 30),
    ]


def totals(timeline_games: list[GameUnlocks], measure: Measure) -> list[tuple[datetime, int, int]]:
    return [(t.at, t.high, t.low) for t in build_timeline(timeline_games).series[measure]]


# A game unlocked 2010-2012, with one undated unlock somewhere between 2009 and 2011.
UNLOCKS = [
    Unlock(day(2012, 1), day(2012, 1), 30),
    Unlock(day(2009, 1), day(2011, 1), 20, is_dated=False),
    Unlock(day(2010, 1), day(2010, 1), 10),
]


def test_gamerscore_and_achievements() -> None:
    games = [GameUnlocks(game(), UNLOCKS)]
    assert totals(games, Measure.GAMERSCORE) == [
        (day(2009, 1), 20, 0),
        (day(2010, 1), 30, 10),
        (day(2011, 1), 30, 30),
        (day(2012, 1), 60, 60),
    ]
    assert totals(games, Measure.ACHIEVEMENTS)[-1] == (day(2012, 1), 3, 3)
    timeline = build_timeline(games)
    assert (timeline.undated, timeline.undated_gamerscore) == (1, 20)
    assert timeline.start == day(2009, 1)


def test_a_game_is_played_from_its_first_unlock() -> None:
    # Started in 2009 at the earliest (the undated unlock), and by 2010 for certain.
    assert totals([GameUnlocks(game(), UNLOCKS)], Measure.GAMES) == [
        (day(2009, 1), 1, 0),
        (day(2010, 1), 1, 1),
    ]


def test_a_completed_game_is_completed_at_its_last_unlock() -> None:
    assert totals([GameUnlocks(game(completed=True), UNLOCKS)], Measure.COMPLETIONS) == [
        (day(2012, 1), 1, 1)
    ]
    assert totals([GameUnlocks(game(), UNLOCKS)], Measure.COMPLETIONS) == []


def test_mythic_could_be_any_time_from_first_unlock_to_last() -> None:
    # Xbox doesn't say which achievements are DLC, so base-game completion can't be pinned.
    assert totals([GameUnlocks(game(mythic=True), UNLOCKS)], Measure.MYTHICS) == [
        (day(2009, 1), 1, 0),
        (day(2012, 1), 1, 1),
    ]


def test_games_without_unlocks_count_for_nothing() -> None:
    games = [GameUnlocks(game(completed=True, mythic=True), [])]
    assert all(series == [] for series in build_timeline(games).series.values())


def test_year_ends() -> None:
    unlocks = [
        Unlock(day(2007, 10), day(2010, 6), 20, is_dated=False),
        Unlock(day(2010, 1), day(2010, 1), 10),
    ]
    ends = build_timeline([GameUnlocks(game(), unlocks)]).year_ends()
    assert [(e.year, e.totals[Measure.GAMERSCORE], e.totals[Measure.GAMES]) for e in ends] == [
        (2007, (20, 0), (1, 0)),
        (2008, (20, 0), (1, 0)),
        (2009, (20, 0), (1, 0)),
        (2010, (30, 30), (1, 1)),
    ]


def test_empty_timeline() -> None:
    timeline = build_timeline([])
    assert timeline.is_empty
    assert timeline.year_ends() == []


@pytest.mark.parametrize(
    ("value", "expected"),
    [("2007-10", day(2007, 10)), (" 2007-10 ", day(2007, 10)), ("2007-13", None), ("", None)],
)
def test_parse_month(value: str, expected: datetime | None) -> None:
    assert parse_month(value) == expected


def test_month_input() -> None:
    assert month_input(day(2007, 10)) == "2007-10"
    assert month_input(None) == ""
