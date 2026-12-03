from pathlib import Path

import pytest

from achievement_hunter.settings import Settings, SettingsStore


def test_defaults_when_there_is_no_file(tmp_path: Path) -> None:
    assert SettingsStore(tmp_path / "settings.json").load() == Settings()


def test_saved_settings_survive_a_restart(tmp_path: Path) -> None:
    path = tmp_path / "nested" / "settings.json"
    SettingsStore(path).save(Settings(always_show_secrets=True))
    assert SettingsStore(path).load().always_show_secrets


@pytest.mark.parametrize(
    "content",
    [
        "not json",
        "[]",
        '{"always_show_secrets": "yes"}',  # wrong type
        '{"unknown": true}',  # e.g. a setting from a newer version
    ],
)
def test_bad_files_fall_back_to_defaults(tmp_path: Path, content: str) -> None:
    path = tmp_path / "settings.json"
    path.write_text(content)
    assert SettingsStore(path).load() == Settings()


def test_in_memory_store_writes_nothing(tmp_path: Path) -> None:
    store = SettingsStore(path=None)
    store.save(Settings(always_show_secrets=True))
    assert store.load().always_show_secrets
    assert list(tmp_path.iterdir()) == []
