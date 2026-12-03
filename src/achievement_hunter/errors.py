"""Exception hierarchy: everything the app raises deliberately is an AchievementHunterError."""


class AchievementHunterError(Exception):
    """Base class for expected, user-reportable errors."""


class AuthError(AchievementHunterError):
    """Signing in to Microsoft or Xbox Live failed."""


class NotSignedInError(AuthError):
    """No usable saved credentials; the user needs to sign in."""

    def __init__(self) -> None:
        super().__init__("Not signed in. Run `achievement-hunter login` first.")


class XboxAccountError(AuthError):
    """Xbox Live refused the account (no profile, region, child account, ...)."""

    MESSAGES = {  # noqa: RUF012 - read-only lookup table
        2148916233: (
            "This Microsoft account has no Xbox profile. Sign in at xbox.com once to create one."
        ),
        2148916235: "Xbox Live isn't available in this account's country/region.",
        2148916238: "Child account: it must be added to a Microsoft family group by an adult.",
    }

    def __init__(self, xerr: int | None) -> None:
        self.xerr = xerr
        super().__init__(
            self.MESSAGES.get(xerr or 0, f"Xbox Live refused this account (XErr {xerr}).")
        )


class XboxApiError(AchievementHunterError):
    """An Xbox Live API request failed."""

    def __init__(self, url: str, status_code: int) -> None:
        self.status_code = status_code
        super().__init__(f"Xbox Live request failed ({status_code}): {url}")
