"""Sign-in state plus cached Xbox Live credentials, shared by the CLI and web app."""

import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import httpx

from achievement_hunter import __version__, xbox_auth
from achievement_hunter.microsoft_auth import DeviceCode, DeviceLoginStatus, MicrosoftAuth
from achievement_hunter.token_store import TokenStore
from achievement_hunter.xbox_auth import XboxCredentials
from achievement_hunter.xbox_client import XboxClient

CREDENTIAL_EXPIRY_MARGIN = timedelta(minutes=5)
HTTP_TIMEOUT_SECONDS = 15


def make_http_client() -> httpx.Client:
    return httpx.Client(
        timeout=HTTP_TIMEOUT_SECONDS,
        headers={"User-Agent": f"achievement-hunter/{__version__}"},
    )


def _utc_now() -> datetime:
    return datetime.now(UTC)


class XboxSession:
    """Hands out authenticated XboxClients, re-authenticating only when XSTS expires."""

    def __init__(
        self,
        http: httpx.Client,
        store: TokenStore,
        *,
        now: Callable[[], datetime] = _utc_now,
    ) -> None:
        self._http = http
        self._auth = MicrosoftAuth(http, store)
        self._now = now
        self._credentials: XboxCredentials | None = None
        self._lock = threading.Lock()  # web requests run on a thread pool

    def is_signed_in(self) -> bool:
        return self._auth.has_saved_credentials()

    def client(self) -> XboxClient:
        with self._lock:
            if self._credentials is None or self._needs_refresh(self._credentials):
                self._credentials = xbox_auth.authenticate(self._http, self._auth.access_token())
            return XboxClient(self._http, self._credentials)

    def start_device_login(self) -> DeviceCode:
        return self._auth.start_device_login()

    def poll_device_login(self, code: DeviceCode) -> DeviceLoginStatus:
        return self._auth.poll_device_login(code)

    def complete_device_login(self, code: DeviceCode) -> None:
        self._auth.complete_device_login(code)

    def sign_out(self) -> None:
        with self._lock:
            self._credentials = None
            self._auth.logout()

    def _needs_refresh(self, credentials: XboxCredentials) -> bool:
        return self._now() >= credentials.expires_at - CREDENTIAL_EXPIRY_MARGIN
