import httpx
import pytest
import respx

from achievement_hunter.errors import AuthError, NotSignedInError
from achievement_hunter.microsoft_auth import (
    DEVICE_CODE_URL,
    EXPIRY_MARGIN_SECONDS,
    TOKEN_URL,
    DeviceCode,
    DeviceLoginStatus,
    MicrosoftAuth,
)
from achievement_hunter.token_store import StoredTokens
from tests.conftest import MemoryTokenStore

NOW = 1_000_000.0
CODE = DeviceCode(
    user_code="ABCD", device_code="dev", verification_uri="https://www.microsoft.com/link"
)


class FakeClock:
    def __init__(self) -> None:
        self.now = NOW
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


def make_auth(http: httpx.Client, store: MemoryTokenStore, clock: FakeClock) -> MicrosoftAuth:
    return MicrosoftAuth(http, store, clock=clock, sleep=clock.sleep)


def pending() -> httpx.Response:
    return httpx.Response(400, json={"error": "authorization_pending"})


def granted(access: str = "new-access", refresh: str | None = "new-refresh") -> httpx.Response:
    body: dict[str, str | int] = {"access_token": access, "expires_in": 3600}
    if refresh:
        body["refresh_token"] = refresh
    return httpx.Response(200, json=body)


def test_not_signed_in(http: httpx.Client) -> None:
    with pytest.raises(NotSignedInError):
        make_auth(http, MemoryTokenStore(), FakeClock()).access_token()


@respx.mock
def test_valid_cached_token_needs_no_network(http: httpx.Client) -> None:
    store = MemoryTokenStore(
        StoredTokens(access_token="cached", refresh_token="r", expires_at=NOW + 10)
    )
    assert make_auth(http, store, FakeClock()).access_token() == "cached"


@respx.mock
def test_expired_token_is_refreshed_and_saved(http: httpx.Client) -> None:
    route = respx.post(TOKEN_URL).mock(return_value=granted())
    store = MemoryTokenStore(StoredTokens(access_token="old", refresh_token="r", expires_at=NOW))

    assert make_auth(http, store, FakeClock()).access_token() == "new-access"
    assert b"grant_type=refresh_token" in route.calls.last.request.content
    assert store.tokens == StoredTokens(
        access_token="new-access",
        refresh_token="new-refresh",
        expires_at=NOW + 3600 - EXPIRY_MARGIN_SECONDS,
    )


@respx.mock
def test_refresh_keeps_old_refresh_token_if_none_returned(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(return_value=granted(refresh=None))
    store = MemoryTokenStore(StoredTokens(access_token="old", refresh_token="keep", expires_at=NOW))

    make_auth(http, store, FakeClock()).access_token()
    assert store.tokens is not None
    assert store.tokens.refresh_token == "keep"


@respx.mock
def test_rejected_refresh_signs_out(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(return_value=httpx.Response(400, json={"error": "invalid_grant"}))
    store = MemoryTokenStore(StoredTokens(access_token="old", refresh_token="r", expires_at=NOW))

    with pytest.raises(NotSignedInError):
        make_auth(http, store, FakeClock()).access_token()
    assert store.tokens is None


@respx.mock
def test_start_device_login(http: httpx.Client) -> None:
    respx.post(DEVICE_CODE_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "user_code": "ABCD",
                "device_code": "dev",
                "verification_uri": "https://www.microsoft.com/link",
                "interval": 5,
                "expires_in": 900,
            },
        )
    )
    assert make_auth(http, MemoryTokenStore(), FakeClock()).start_device_login() == CODE


@respx.mock
def test_device_login_polls_until_granted(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(side_effect=[pending(), pending(), granted()])
    store, clock = MemoryTokenStore(), FakeClock()

    make_auth(http, store, clock).complete_device_login(CODE)
    assert clock.sleeps == [5, 5, 5]
    assert store.tokens is not None
    assert store.tokens.access_token == "new-access"


@respx.mock
def test_device_login_backs_off_on_slow_down(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(
        side_effect=[httpx.Response(400, json={"error": "slow_down"}), granted()]
    )
    clock = FakeClock()
    make_auth(http, MemoryTokenStore(), clock).complete_device_login(CODE)
    assert clock.sleeps == [5, 10]


@respx.mock
def test_device_login_declined(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(
        return_value=httpx.Response(
            400, json={"error": "authorization_declined", "error_description": "User said no"}
        )
    )
    with pytest.raises(AuthError, match="User said no"):
        make_auth(http, MemoryTokenStore(), FakeClock()).complete_device_login(CODE)


@respx.mock
def test_device_login_times_out(http: httpx.Client) -> None:
    respx.post(TOKEN_URL).mock(return_value=pending())
    code = CODE.model_copy(update={"expires_in": 12})
    with pytest.raises(AuthError, match="timed out"):
        make_auth(http, MemoryTokenStore(), FakeClock()).complete_device_login(code)


@respx.mock
@pytest.mark.parametrize(
    ("response", "expected"),
    [
        (pending(), DeviceLoginStatus.PENDING),
        (httpx.Response(400, json={"error": "slow_down"}), DeviceLoginStatus.SLOW_DOWN),
        (granted(), DeviceLoginStatus.COMPLETE),
    ],
)
def test_poll_device_login_once(
    http: httpx.Client, response: httpx.Response, expected: DeviceLoginStatus
) -> None:
    respx.post(TOKEN_URL).mock(return_value=response)
    store = MemoryTokenStore()
    auth = make_auth(http, store, FakeClock())

    assert auth.poll_device_login(CODE) is expected
    assert auth.has_saved_credentials() is (expected is DeviceLoginStatus.COMPLETE)
