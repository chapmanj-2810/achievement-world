"""App-facing data models, normalised across Xbox 360 and modern (Xbox One+) titles."""

from dataclasses import dataclass
from datetime import datetime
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


@dataclass(frozen=True, slots=True)
class Achievement:
    id: str
    name: str
    description: str
    gamerscore: int
    unlocked_at: datetime | None  # None while locked
    is_secret: bool

    @property
    def is_unlocked(self) -> bool:
        return self.unlocked_at is not None
