"""Microsoft account sign-in via the login.live.com device-code flow.

The user visits microsoft.com/link and enters a short code; we poll until they finish.

NOTE: this borrows the Xbox app's public client ID. That's acceptable for personal
experimentation but must be replaced with our own Entra app registration before the
app is shared with anyone.
"""

import time
from collections.abc import Callable
from enum import StrEnum

import httpx
from pydantic import BaseModel

from achievement_hunter.errors import AuthError, NotSignedInError
from achievement_hunter.token_store import StoredTokens, TokenStore

CLIENT_ID = "000000004C12AE6F"
SCOPE = "service::user.auth.xboxlive.com::MBI_SSL"
DEVICE_CODE_URL = "https://login.live.com/oauth20_connect.srf"
TOKEN_URL = "https://login.live.com/oauth20_token.srf"  # noqa: S105 - a URL, not a secret
DEVICE_CODE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"

EXPIRY_MARGIN_SECONDS = 60
SLOW_DOWN_SECONDS = 5


class DeviceLoginStatus(StrEnum):
    PENDING = "authorization_pending"
    SLOW_DOWN = "slow_down"
    COMPLETE = "complete"


class DeviceCode(BaseModel):
    user_code: str
    device_code: str
    verification_uri: str
    interval: int = 5
    expires_in: int = 900


class _TokenResponse(BaseModel):
    access_token: str
    refresh_token: str | None = None
    expires_in: int = 3600


class _PendingAuthorization(Exception):
    def __init__(self, error: str) -> None:
        self.error = error


class MicrosoftAuth:
    def __init__(
        self,
        http: httpx.Client,
        store: TokenStore,
        *,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._http = http
        self._store = store
        self._clock = clock
        self._sleep = sleep

    def has_saved_credentials(self) -> bool:
        return self._store.load() is not None

    def access_token(self) -> str:
        """Return a valid access token, refreshing silently if needed."""
        tokens = self._store.load()
        if tokens is None:
            raise NotSignedInError
        if not tokens.is_expired(self._clock()):
            return tokens.access_token
        try:
            tokens = self._request_tokens(
                {
                    "grant_type": "refresh_token",
                    "refresh_token": tokens.refresh_token,
                    "scope": SCOPE,
                },
                previous_refresh_token=tokens.refresh_token,
            )
        except (AuthError, _PendingAuthorization):
            self._store.clear()
            raise NotSignedInError from None
        return tokens.access_token

    def start_device_login(self) -> DeviceCode:
        response = self._http.post(
            DEVICE_CODE_URL,
            data={"client_id": CLIENT_ID, "scope": SCOPE, "response_type": "device_code"},
        )
        if response.is_error:
            raise AuthError(f"Couldn't start sign-in ({response.status_code}).")
        return DeviceCode.model_validate(response.json())

    def complete_device_login(self, code: DeviceCode) -> None:
        """Poll until the user finishes signing in, then save their tokens."""
        interval = code.interval
        deadline = self._clock() + code.expires_in
        while self._clock() < deadline:
            self._sleep(interval)
            status = self.poll_device_login(code)
            if status is DeviceLoginStatus.COMPLETE:
                return
            if status is DeviceLoginStatus.SLOW_DOWN:
                interval += SLOW_DOWN_SECONDS
        raise AuthError("Sign-in timed out. Please try again.")

    def poll_device_login(self, code: DeviceCode) -> DeviceLoginStatus:
        """Check once whether the user has finished signing in; saves tokens if so."""
        try:
            self._request_tokens({"grant_type": DEVICE_CODE_GRANT, "device_code": code.device_code})
        except _PendingAuthorization as pending:
            return DeviceLoginStatus(pending.error)
        return DeviceLoginStatus.COMPLETE

    def logout(self) -> None:
        self._store.clear()

    def _request_tokens(
        self, form: dict[str, str], previous_refresh_token: str | None = None
    ) -> StoredTokens:
        response = self._http.post(TOKEN_URL, data={"client_id": CLIENT_ID, **form})
        body = response.json()
        error = body.get("error")
        if error in ("authorization_pending", "slow_down"):
            raise _PendingAuthorization(error)
        if error or response.is_error:
            raise AuthError(f"Sign-in failed: {body.get('error_description', error)}")

        parsed = _TokenResponse.model_validate(body)
        refresh_token = parsed.refresh_token or previous_refresh_token
        if refresh_token is None:
            raise AuthError("Sign-in failed: Microsoft didn't return a refresh token.")
        tokens = StoredTokens(
            access_token=parsed.access_token,
            refresh_token=refresh_token,
            expires_at=self._clock() + parsed.expires_in - EXPIRY_MARGIN_SECONDS,
        )
        self._store.save(tokens)
        return tokens
