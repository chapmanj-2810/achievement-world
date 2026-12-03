"""Persistent storage for Microsoft account tokens, backed by the OS keychain."""

import contextlib
from typing import Protocol

import keyring
import keyring.errors
from pydantic import BaseModel, ValidationError

from achievement_world.old_name import NEW_NAME, OLD_NAME

KEYRING_SERVICE = NEW_NAME
KEYRING_ACCOUNT = "microsoft-account"


class StoredTokens(BaseModel):
    access_token: str
    refresh_token: str
    expires_at: float  # Unix timestamp

    def is_expired(self, now: float) -> bool:
        return now >= self.expires_at


class TokenStore(Protocol):
    def load(self) -> StoredTokens | None: ...
    def save(self, tokens: StoredTokens) -> None: ...
    def clear(self) -> None: ...


class KeyringTokenStore:
    """Stores tokens in the macOS Keychain / Windows Credential Manager / Secret Service."""

    def __init__(
        self,
        service: str = KEYRING_SERVICE,
        account: str = KEYRING_ACCOUNT,
        old_service: str | None = OLD_NAME,
    ) -> None:
        self._service = service
        self._account = account
        self._old_service = old_service

    def load(self) -> StoredTokens | None:
        raw = keyring.get_password(self._service, self._account) or self._take_old_entry()
        if raw is None:
            return None
        try:
            return StoredTokens.model_validate_json(raw)
        except ValidationError:
            return None  # Unreadable entry: treat as signed out.

    def save(self, tokens: StoredTokens) -> None:
        keyring.set_password(self._service, self._account, tokens.model_dump_json())

    def clear(self) -> None:
        with contextlib.suppress(keyring.errors.PasswordDeleteError):  # Nothing stored.
            keyring.delete_password(self._service, self._account)

    def _take_old_entry(self) -> str | None:
        """Move a sign-in saved under the app's old name to the new one."""
        if self._old_service is None:
            return None
        raw = keyring.get_password(self._old_service, self._account)
        if raw is not None:
            keyring.set_password(self._service, self._account, raw)
            keyring.delete_password(self._old_service, self._account)
        return raw
