"""App-facing data models, normalised across Xbox 360 and modern (Xbox One+) titles."""

from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum


class Generation(StrEnum):
    XBOX_360 = "xbox360"
    MODERN = "modern"


class PlayOn(StrEnum):
    """The newest hardware a title can be played on, from Xbox's own device list."""

    SERIES = "series"  # Xbox Series X|S (native, or backward compatible for 360 games)
    XBOX_360 = "xbox360"  # Xbox 360 only: not backward compatible
    PC = "pc"  # PC and/or mobile only
    UNKNOWN = "unknown"

    @classmethod
    def from_devices(cls, devices: tuple[str, ...]) -> "PlayOn":
        # Xbox One games also run on Series X|S, so either counts as "plays on Series".
        if "XboxSeries" in devices or "XboxOne" in devices:
            return cls.SERIES
        if "Xbox360" in devices:
            return cls.XBOX_360
        if devices:
            return cls.PC
        return cls.UNKNOWN

    @property
    def label(self) -> str:
        return _PLAY_ON_LABELS[self]


class Rarity(StrEnum):
    """How few gamers have unlocked an achievement.

    Xbox itself only has Common and Rare (under 10%); Ultra rare (under 1%) is ours.
    """

    COMMON = "common"
    RARE = "rare"
    ULTRA_RARE = "ultra-rare"

    @classmethod
    def from_percentage(cls, percentage: float) -> "Rarity":
        if percentage < ULTRA_RARE_BELOW_PERCENT:
            return cls.ULTRA_RARE
        if percentage < RARE_BELOW_PERCENT:
            return cls.RARE
        return cls.COMMON

    @property
    def label(self) -> str:
        return _RARITY_LABELS[self]


RARE_BELOW_PERCENT = 10.0  # Xbox's own cut-off
ULTRA_RARE_BELOW_PERCENT = 1.0
_RARITY_LABELS = {Rarity.COMMON: "Common", Rarity.RARE: "Rare", Rarity.ULTRA_RARE: "Ultra rare"}


def format_percent(value: float) -> str:
    """41.4%, or two decimals under 1% so ultra rare ones don't all read "0.3%"."""
    if value < 0.01:
        return "under 0.01%"
    return f"{value:.1f}%" if value >= 1 else f"{value:.2f}%"


_PLAY_ON_LABELS = {
    PlayOn.SERIES: "Series X|S",
    PlayOn.XBOX_360: "Xbox 360 only",
    PlayOn.PC: "PC / mobile",
    PlayOn.UNKNOWN: "Unknown",
}


@dataclass(frozen=True, slots=True)
class Profile:
    xuid: str
    gamertag: str
    gamerscore: int
    gamerpic_url: str | None = None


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
    devices: tuple[str, ...] = ()

    @property
    def play_on(self) -> PlayOn:
        return PlayOn.from_devices(self.devices)

    @property
    def is_backward_compatible(self) -> bool:
        """An Xbox 360 game that plays on Xbox Series X|S."""
        return self.generation is Generation.XBOX_360 and self.play_on is PlayOn.SERIES

    @property
    def is_completed(self) -> bool:
        return self.total_gamerscore > 0 and self.current_gamerscore >= self.total_gamerscore


@dataclass(frozen=True, slots=True)
class TitleDetails:
    """Store details for a game page. Either may be missing (e.g. delisted 360 games)."""

    description: str | None = None
    screenshot_url: str | None = None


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
    unlocked_by_percent: float | None = None  # share of the game's players who unlocked it

    @property
    def rarity(self) -> Rarity | None:
        if self.unlocked_by_percent is None:
            return None
        return Rarity.from_percentage(self.unlocked_by_percent)

    @property
    def is_locked_secret(self) -> bool:
        """Its name and description are spoilers, so hide them unless asked."""
        return self.is_secret and not self.is_unlocked


_EARLIEST = datetime.min.replace(tzinfo=UTC)


def sort_for_display(achievements: list[Achievement]) -> list[Achievement]:
    """Unlocked first (most recent first, unknown dates last), then locked in game order."""
    unlocked = sorted(
        (a for a in achievements if a.is_unlocked),
        key=lambda a: a.unlocked_at or _EARLIEST,
        reverse=True,
    )
    return [*unlocked, *(a for a in achievements if not a.is_unlocked)]
