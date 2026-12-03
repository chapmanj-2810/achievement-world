import json
from datetime import UTC, datetime

import httpx
import pytest
import respx

from achievement_hunter import xbox_auth
from achievement_hunter.errors import AuthError, XboxAccountError


def mock_user_token() -> respx.Route:
    return respx.post(xbox_auth.USER_AUTH_URL).mock(
        return_value=httpx.Response(200, json={"Token": "user-token"})
    )


@respx.mock
def test_authenticate(http: httpx.Client) -> None:
    user_route = mock_user_token()
    xsts_route = respx.post(xbox_auth.XSTS_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "Token": "xsts-token",
                "NotAfter": "2026-12-04T06:00:00.1234567Z",
                "DisplayClaims": {"xui": [{"uhs": "uhs123", "xid": "2535", "gtg": "Tester"}]},
            },
        )
    )

    creds = xbox_auth.authenticate(http, "ms-token")

    assert (
        json.loads(user_route.calls.last.request.content)["Properties"]["RpsTicket"] == "t=ms-token"
    )
    assert json.loads(xsts_route.calls.last.request.content)["Properties"]["UserTokens"] == [
        "user-token"
    ]
    assert creds.xuid == "2535"
    assert creds.gamertag == "Tester"
    assert creds.expires_at == datetime(2026, 12, 4, 6, 0, 0, 123456, tzinfo=UTC)
    assert creds.authorization_header == "XBL3.0 x=uhs123;xsts-token"


@respx.mock
def test_user_token_failure(http: httpx.Client) -> None:
    respx.post(xbox_auth.USER_AUTH_URL).mock(return_value=httpx.Response(400))
    with pytest.raises(AuthError, match="400"):
        xbox_auth.authenticate(http, "bad")


@respx.mock
def test_account_without_xbox_profile(http: httpx.Client) -> None:
    mock_user_token()
    respx.post(xbox_auth.XSTS_URL).mock(return_value=httpx.Response(401, json={"XErr": 2148916233}))
    with pytest.raises(XboxAccountError, match="no Xbox profile") as excinfo:
        xbox_auth.authenticate(http, "ms-token")
    assert excinfo.value.xerr == 2148916233


@respx.mock
def test_unknown_xerr(http: httpx.Client) -> None:
    mock_user_token()
    respx.post(xbox_auth.XSTS_URL).mock(return_value=httpx.Response(401, json={"XErr": 42}))
    with pytest.raises(XboxAccountError, match="XErr 42"):
        xbox_auth.authenticate(http, "ms-token")
