from collections.abc import Iterator
from datetime import UTC, datetime

import httpx
import keyring
import pytest
from keyring.backend import KeyringBackend

from achievement_world.token_store import StoredTokens
from achievement_world.xbox_auth import XboxCredentials


class InMemoryKeyring(KeyringBackend):
    priority = 1

    def __init__(self) -> None:
        self.passwords: dict[tuple[str, str], str] = {}

    def get_password(self, service: str, username: str) -> str | None:
        return self.passwords.get((service, username))

    def set_password(self, service: str, username: str, password: str) -> None:
        self.passwords[(service, username)] = password

    def delete_password(self, service: str, username: str) -> None:
        if (service, username) not in self.passwords:
            raise keyring.errors.PasswordDeleteError
        del self.passwords[(service, username)]


@pytest.fixture(autouse=True)
def fake_home(tmp_path_factory: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch) -> None:
    """Never touch the real home folder (where the app keeps its data) from tests."""
    monkeypatch.setenv("HOME", str(tmp_path_factory.mktemp("home")))


@pytest.fixture(autouse=True)
def memory_keyring() -> Iterator[InMemoryKeyring]:
    """Never touch the real OS keychain from tests."""
    previous = keyring.get_keyring()
    backend = InMemoryKeyring()
    keyring.set_keyring(backend)
    yield backend
    keyring.set_keyring(previous)


class MemoryTokenStore:
    def __init__(self, tokens: StoredTokens | None = None) -> None:
        self.tokens = tokens

    def load(self) -> StoredTokens | None:
        return self.tokens

    def save(self, tokens: StoredTokens) -> None:
        self.tokens = tokens

    def clear(self) -> None:
        self.tokens = None


@pytest.fixture
def http() -> Iterator[httpx.Client]:
    with httpx.Client() as client:
        yield client


@pytest.fixture
def credentials() -> XboxCredentials:
    return XboxCredentials(
        user_hash="uhs123",
        xsts_token="xsts-token",
        xuid="2535",
        expires_at=datetime(2030, 1, 1, tzinfo=UTC),
        gamertag="Tester",
    )
