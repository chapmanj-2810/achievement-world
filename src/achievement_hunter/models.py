"""App-facing data models, normalised across Xbox 360 and modern (Xbox One+) titles."""

from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum


class Generation(StrEnum):
    XBOX_360 = "xbox360"
    MODERN = "modern"


@dataclass(frozen=True, slots=True)
class Profile:
    xuid: str
    gamertag: str
    gamerscore: int


@dataclass(frozen=True, slots=True)
class TitleProgress:
    title_id: str
    name: str
    generation: Generation
    current_achievements: int
    total_achievements: int
    current_gamerscore: int
    total_gamerscore: int
    progress_percentage: float
    last_played: datetime | None
    image_url: str | None = None
    # Mythic = every original (base game) achievement unlocked; DLC doesn't count.
    # Xbox computes this server-side. Titles without a base-game group can't be Mythic.
    is_mythic: bool = False
    mythic_eligible: bool = False

    @property
    def is_completed(self) -> bool:
        return self.total_gamerscore > 0 and self.current_gamerscore >= self.total_gamerscore


@dataclass(frozen=True, slots=True)
class Achievement:
    id: str
    name: str
    description: str
    gamerscore: int
    is_unlocked: bool
    unlocked_at: datetime | None  # None while locked, or if Xbox doesn't know when
    is_secret: bool
    icon_url: str | None = None


_EARLIEST = datetime.min.replace(tzinfo=UTC)


def sort_for_display(achievements: list[Achievement]) -> list[Achievement]:
    """Unlocked first (most recent first, unknown dates last), then locked in game order."""
    unlocked = sorted(
        (a for a in achievements if a.is_unlocked),
        key=lambda a: a.unlocked_at or _EARLIEST,
        reverse=True,
    )
    return [*unlocked, *(a for a in achievements if not a.is_unlocked)]
