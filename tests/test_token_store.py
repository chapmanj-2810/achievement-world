from achievement_hunter.token_store import (
    KEYRING_ACCOUNT,
    KEYRING_SERVICE,
    KeyringTokenStore,
    StoredTokens,
)
from tests.conftest import InMemoryKeyring

TOKENS = StoredTokens(access_token="a", refresh_token="r", expires_at=100.0)


def test_round_trip() -> None:
    store = KeyringTokenStore()
    store.save(TOKENS)
    assert store.load() == TOKENS


def test_load_when_empty_returns_none() -> None:
    assert KeyringTokenStore().load() is None


def test_corrupt_entry_is_treated_as_signed_out(memory_keyring: InMemoryKeyring) -> None:
    memory_keyring.set_password(KEYRING_SERVICE, KEYRING_ACCOUNT, "not json")
    assert KeyringTokenStore().load() is None


def test_clear_is_idempotent() -> None:
    store = KeyringTokenStore()
    store.save(TOKENS)
    store.clear()
    store.clear()
    assert store.load() is None


def test_is_expired() -> None:
    assert not TOKENS.is_expired(now=99.0)
    assert TOKENS.is_expired(now=100.0)
