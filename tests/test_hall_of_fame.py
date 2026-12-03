from datetime import UTC, datetime
from pathlib import Path

import pytest

from achievement_hunter.hall_of_fame import HallOfFameFullError, HallOfFameStore
from achievement_hunter.models import Achievement, Generation, TitleProgress

TITLE = TitleProgress(
    title_id="1",
    name="Borderlands 2",
    generation=Generation.XBOX_360,
    current_achievements=1,
    total_achievements=2,
    current_gamerscore=10,
    total_gamerscore=20,
    progress_percentage=50,
    last_played=None,
)


def unlocked(id_: str) -> Achievement:
    return Achievement(
        id_,
        f"Achievement {id_}",
        "Did it",
        10,
        True,
        datetime(2024, 3, 1, tzinfo=UTC),
        False,
        icon_url="https://img.example/a.png",
        unlocked_by_percent=0.42,
    )


def test_entries_survive_a_restart(tmp_path: Path) -> None:
    path = tmp_path / "nested" / "hall-of-fame.json"
    HallOfFameStore(path).add(TITLE, unlocked("a"))
    [entry] = HallOfFameStore(path).entries()
    assert entry.title_name == "Borderlands 2"
    assert entry.achievement == unlocked("a")


def test_adding_twice_keeps_one(tmp_path: Path) -> None:
    store = HallOfFameStore(tmp_path / "h.json")
    store.add(TITLE, unlocked("a"))
    store.add(TITLE, unlocked("a"))
    assert len(store.entries()) == 1


def test_entries_keep_the_order_they_were_added() -> None:
    store = HallOfFameStore(path=None)
    for id_ in "cab":
        store.add(TITLE, unlocked(id_))
    assert [e.achievement.id for e in store.entries()] == ["c", "a", "b"]
    assert store.keys() == {("1", "a"), ("1", "b"), ("1", "c")}


def test_full_hall_of_fame_refuses_more() -> None:
    store = HallOfFameStore(path=None, slots=2)
    store.add(TITLE, unlocked("a"))
    store.add(TITLE, unlocked("b"))
    with pytest.raises(HallOfFameFullError, match="full"):
        store.add(TITLE, unlocked("c"))


def test_remove(tmp_path: Path) -> None:
    path = tmp_path / "h.json"
    store = HallOfFameStore(path)
    store.add(TITLE, unlocked("a"))
    store.add(TITLE, unlocked("b"))
    store.remove("1", "a")
    store.remove("1", "missing")  # no-op
    assert [e.achievement.id for e in HallOfFameStore(path).entries()] == ["b"]


@pytest.mark.parametrize("content", ["not json", "{}", '[{"title_id": "1"}]', "[1]"])
def test_bad_files_are_ignored(tmp_path: Path, content: str) -> None:
    path = tmp_path / "h.json"
    path.write_text(content)
    assert HallOfFameStore(path).entries() == []


def test_one_bad_entry_doesnt_lose_the_rest(tmp_path: Path) -> None:
    path = tmp_path / "h.json"
    HallOfFameStore(path).add(TITLE, unlocked("a"))
    path.write_text(path.read_text().replace("[", '[{"broken": true},', 1))
    assert [e.achievement.id for e in HallOfFameStore(path).entries()] == ["a"]
