from datetime import UTC, datetime, timedelta

import httpx
import pytest

from achievement_hunter import xbox_auth
from achievement_hunter.session import CREDENTIAL_EXPIRY_MARGIN, XboxSession
from achievement_hunter.token_store import StoredTokens
from achievement_hunter.xbox_auth import XboxCredentials
from tests.conftest import MemoryTokenStore

NOW = datetime(2026, 12, 3, 12, tzinfo=UTC)


def creds(expires_at: datetime) -> XboxCredentials:
    return XboxCredentials(user_hash="u", xsts_token="x", xuid="1", expires_at=expires_at)


@pytest.fixture
def signed_in_store() -> MemoryTokenStore:
    return MemoryTokenStore(StoredTokens(access_token="a", refresh_token="r", expires_at=1e12))


@pytest.fixture
def auth_calls(monkeypatch: pytest.MonkeyPatch) -> list[datetime]:
    """Record xbox_auth.authenticate calls; each issues credentials valid for one hour."""
    calls: list[datetime] = []

    def fake_authenticate(http: httpx.Client, token: str) -> XboxCredentials:
        calls.append(NOW)
        return creds(NOW + timedelta(hours=1))

    monkeypatch.setattr(xbox_auth, "authenticate", fake_authenticate)
    return calls


def test_credentials_are_cached_until_near_expiry(
    http: httpx.Client, signed_in_store: MemoryTokenStore, auth_calls: list[datetime]
) -> None:
    now = NOW
    session = XboxSession(http, signed_in_store, now=lambda: now)

    session.client()
    session.client()
    assert len(auth_calls) == 1

    now = NOW + timedelta(hours=1) - CREDENTIAL_EXPIRY_MARGIN
    session.client()
    assert len(auth_calls) == 2


def test_sign_out_clears_tokens_and_cached_credentials(
    http: httpx.Client, signed_in_store: MemoryTokenStore, auth_calls: list[datetime]
) -> None:
    session = XboxSession(http, signed_in_store, now=lambda: NOW)
    session.client()
    assert session.is_signed_in()

    session.sign_out()

    assert not session.is_signed_in()
    assert signed_in_store.tokens is None
