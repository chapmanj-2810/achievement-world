"""Read-only client for the Xbox Live web APIs we use.

Raw API payloads are parsed with private pydantic models, then normalised into the
app-facing dataclasses in `models`. Xbox 360 titles use the v1 achievements API;
modern titles use v2.
"""

import re
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from achievement_hunter.errors import XboxApiError
from achievement_hunter.models import (
    Achievement,
    Generation,
    Profile,
    TitleDetails,
    TitleProgress,
)
from achievement_hunter.xbox_auth import XboxCredentials

PROFILE_URL = "https://profile.xboxlive.com/users/xuid({xuid})/profile/settings"
TITLE_HISTORY_URL = "https://titlehub.xboxlive.com/users/xuid({xuid})/titles/titlehistory/decoration/achievement,productid"
TITLE_DETAILS_URL = (
    "https://titlehub.xboxlive.com/users/xuid({xuid})/titles/titleid({title_id})"
    "/decoration/detail,image"
)
ACHIEVEMENTS_URL = "https://achievements.xboxlive.com/users/xuid({xuid})/achievements"
TITLE_ACHIEVEMENTS_URL = "https://achievements.xboxlive.com/users/xuid({xuid})/titleachievements"
PAGE_SIZE = 1000
# Achievement contract versions that include rarity (the share of players who unlocked
# each one). Same fields as the older versions otherwise.
MODERN_CONTRACT = "4"
LEGACY_CONTRACT = "3"
SOURCE_VERSION_360 = 1
# Xbox reports placeholder dates (e.g. 1753-01-01) for offline 360 unlocks; anything
# before the Xbox 360 launched means "unlocked, time unknown".
EARLIEST_REAL_UNLOCK = datetime(2005, 11, 1, tzinfo=UTC)
# Store images accept a width; full-size screenshots are ~2x bigger than a banner needs.
STORE_IMAGE_HOST = "store-images.s-microsoft.com"
SCREENSHOT_WIDTH = 1600
MAX_DESCRIPTION_CHARS = 400
# Boilerplate that old Games on Demand listings put at the start of their descriptions.
_DESCRIPTION_NOISE = re.compile(
    r"The Games on Demand version supports[^.]*\.\s*|Download the manual for this game[^.]*\.\s*"
    r"|Some multi-?player functionalit(?:y|ies) may no longer be supported\.\s*",
    re.IGNORECASE,
)
GAMERPIC_SIZE = 128  # px; shown at 32px, so sharp on high-DPI screens too
# The old Xbox 360 Marketplace's image store, still online. Every 360 game has its box art
# and a 1280x720 dashboard background here, keyed by title ID, even games that are no
# longer sold (which titlehub has no images for). Plain http only: its https endpoint
# doesn't answer.
LEGACY_MARKETPLACE_IMAGE_URL = (
    "http://download.xbox.com/content/images/66acd000-77fe-1000-9115-d802{title_id:08x}/1033/{file}"
)
LEGACY_ICON_URL = "https://image-ssl.xboxlive.com/global/t.{title_id:x}/ach/0/{image_id:x}"


class _ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# --- Title history (titlehub) ----------------------------------------------


class _TitleAchievementSummary(_ApiModel):
    current_achievements: int = 0
    total_achievements: int = 0
    current_gamerscore: int = 0
    total_gamerscore: int = 0
    progress_percentage: float = 0.0
    source_version: int = 2
    is_mythic: bool = False
    base_game_count: int = 0


class _TitleHistory(_ApiModel):
    last_time_played: datetime | None = None


class _ProductDevices(_ApiModel):
    devices: list[str] = []


class _Title(_ApiModel):
    title_id: str
    name: str
    display_image: str | None = None
    # Top-level `devices` only covers the title's primary store product (e.g. MCC's PC
    # listing), so we merge in the devices of every product (MCC's Xbox listing).
    devices: list[str] = []
    product_ids_with_device_types: list[_ProductDevices] = []
    achievement: _TitleAchievementSummary | None = None
    title_history: _TitleHistory | None = None


class _Image(_ApiModel):
    type: str
    url: str


class _Detail(_ApiModel):
    description: str | None = None
    short_description: str | None = None


class _TitleWithDetails(_ApiModel):
    name: str = ""
    detail: _Detail | None = None
    images: list[_Image] = []


class _TitleDetailsResponse(_ApiModel):
    titles: list[_TitleWithDetails] = []


class _TitleHubResponse(_ApiModel):
    titles: list[_Title] = []


# --- Achievements v2 (modern) ----------------------------------------------


class _Reward(_ApiModel):
    type: str
    value: str


class _MediaAsset(_ApiModel):
    type: str
    url: str


class _Rarity(_ApiModel):
    current_percentage: float | None = None


class _Progression(_ApiModel):
    time_unlocked: datetime | None = None


class _ModernAchievement(_ApiModel):
    id: str
    name: str
    description: str = ""
    locked_description: str = ""
    progress_state: str
    progression: _Progression
    rewards: list[_Reward] = []
    media_assets: list[_MediaAsset] = []
    is_secret: bool = False
    rarity: _Rarity | None = None


# --- Achievements v1 (Xbox 360) --------------------------------------------


class _LegacyAchievement(_ApiModel):
    id: int
    title_id: int
    name: str
    description: str = ""
    locked_description: str = ""
    gamerscore: int = 0
    unlocked: bool = False
    is_secret: bool = False
    image_id: int | None = None
    time_unlocked: datetime | None = None
    rarity: _Rarity | None = None


class _PagingInfo(_ApiModel):
    continuation_token: str | None = None


class XboxClient:
    def __init__(self, http: httpx.Client, credentials: XboxCredentials) -> None:
        self._http = http
        self._credentials = credentials

    @property
    def xuid(self) -> str:
        return self._credentials.xuid

    def profile(self) -> Profile:
        body = self._get(
            PROFILE_URL.format(xuid=self.xuid),
            params={"settings": "Gamertag,Gamerscore,GameDisplayPicRaw"},
        )
        settings = {s["id"]: s["value"] for s in body["profileUsers"][0]["settings"]}
        return Profile(
            xuid=self.xuid,
            gamertag=settings.get("Gamertag") or self._credentials.gamertag or "",
            gamerscore=int(settings.get("Gamerscore", 0)),
            gamerpic_url=_gamerpic(settings.get("GameDisplayPicRaw")),
        )

    def title_history(self) -> list[TitleProgress]:
        """Titles the user has played, most recently played first.

        Leaves out titles with nothing to earn: apps like Halo Waypoint (which Xbox
        still labels a "Game") and the odd PC/mobile game without achievements.
        """
        body = _TitleHubResponse.model_validate(self._get(TITLE_HISTORY_URL.format(xuid=self.xuid)))
        return [_to_title_progress(t) for t in body.titles if _has_achievements(t)]

    def title_details(self, title_id: str) -> TitleDetails:
        body = _TitleDetailsResponse.model_validate(
            self._get(TITLE_DETAILS_URL.format(xuid=self.xuid, title_id=title_id))
        )
        if not body.titles:
            return TitleDetails()
        title = body.titles[0]
        detail = title.detail or _Detail()
        screenshot = next((i.url for i in title.images if i.type == "Screenshot"), None)
        return TitleDetails(
            description=_description(title.name, detail),
            screenshot_url=_sized(screenshot) if screenshot else None,
        )

    def achievements(self, title: TitleProgress) -> list[Achievement]:
        if title.generation is Generation.XBOX_360:
            return self._legacy_achievements(title.title_id)
        return [
            _from_modern(_ModernAchievement.model_validate(raw))
            for raw in self._paged(ACHIEVEMENTS_URL, title.title_id, contract=MODERN_CONTRACT)
        ]

    def unlocked_achievements(self, title: TitleProgress) -> list[Achievement]:
        """Only the achievements the user has unlocked: one request, however big the game."""
        if title.generation is Generation.XBOX_360:
            # The 360 /achievements endpoint only ever lists unlocked ones.
            return [
                _from_legacy(a, a)
                for a in (
                    _LegacyAchievement.model_validate(raw)
                    for raw in self._paged(ACHIEVEMENTS_URL, title.title_id, LEGACY_CONTRACT)
                )
            ]
        return [
            _from_modern(_ModernAchievement.model_validate(raw))
            for raw in self._paged(
                ACHIEVEMENTS_URL, title.title_id, MODERN_CONTRACT, unlocked_only=True
            )
        ]

    def _legacy_achievements(self, title_id: str) -> list[Achievement]:
        # /titleachievements lists every achievement but never marks any unlocked;
        # /achievements lists only the user's unlocked ones (with unlock times).
        unlocked = {
            a.id: a
            for a in (
                _LegacyAchievement.model_validate(raw)
                for raw in self._paged(ACHIEVEMENTS_URL, title_id, LEGACY_CONTRACT)
            )
        }
        return [
            _from_legacy(a, unlocked.get(a.id))
            for a in (
                _LegacyAchievement.model_validate(raw)
                for raw in self._paged(TITLE_ACHIEVEMENTS_URL, title_id, LEGACY_CONTRACT)
            )
        ]

    def _paged(
        self, url_template: str, title_id: str, contract: str, unlocked_only: bool = False
    ) -> Iterator[dict[str, Any]]:
        params: dict[str, str | int] = {"titleId": title_id, "maxItems": PAGE_SIZE}
        if unlocked_only:
            params["unlockedOnly"] = "true"
        while True:
            body = self._get(url_template.format(xuid=self.xuid), params=params, contract=contract)
            yield from body.get("achievements", [])
            token = _PagingInfo.model_validate(body.get("pagingInfo") or {}).continuation_token
            if not token:
                return
            params["continuationToken"] = token

    def _get(
        self, url: str, params: dict[str, str | int] | None = None, contract: str = "2"
    ) -> dict[str, Any]:
        response = self._http.get(
            url,
            params=params,
            headers={
                "Authorization": self._credentials.authorization_header,
                "x-xbl-contract-version": contract,
                "Accept-Language": "en-GB",
            },
        )
        if response.is_error:
            raise XboxApiError(url, response.status_code)
        body: dict[str, Any] = response.json()
        return body


def legacy_marketplace_image(title_id: str, file: str) -> str:
    """An Xbox 360 Marketplace image: "boxartlg.jpg" (219x300) or "background.jpg"."""
    return LEGACY_MARKETPLACE_IMAGE_URL.format(title_id=int(title_id), file=file)


def _has_achievements(title: _Title) -> bool:
    # Modern titles report totalAchievements as 0, so gamerscore is the reliable signal.
    summary = title.achievement
    return summary is not None and (summary.total_gamerscore > 0 or summary.total_achievements > 0)


def _to_title_progress(title: _Title) -> TitleProgress:
    summary = title.achievement or _TitleAchievementSummary()
    is_360 = summary.source_version == SOURCE_VERSION_360
    return TitleProgress(
        title_id=title.title_id,
        name=title.name,
        generation=Generation.XBOX_360 if is_360 else Generation.MODERN,
        current_achievements=summary.current_achievements,
        total_achievements=summary.total_achievements,
        current_gamerscore=summary.current_gamerscore,
        total_gamerscore=summary.total_gamerscore,
        progress_percentage=summary.progress_percentage,
        last_played=title.title_history.last_time_played if title.title_history else None,
        image_url=title.display_image
        or (legacy_marketplace_image(title.title_id, "boxartlg.jpg") if is_360 else None),
        is_mythic=summary.is_mythic,
        mythic_eligible=summary.base_game_count > 0,
        devices=_all_devices(title),
    )


MIN_DESCRIPTION_WORDS = 5


def _description(name: str, detail: _Detail) -> str | None:
    """The short blurb, else the full description, skipping placeholder text.

    Some old listings use the game's name or the publisher ("Microsoft Game Studios") as
    their description; showing nothing is better than that.
    """
    for text in (detail.short_description, detail.description):
        brief = _brief(text)
        if (
            brief
            and len(brief.split()) >= MIN_DESCRIPTION_WORDS
            and brief.casefold() != name.casefold()
        ):
            return brief
    return None


def _brief(text: str | None) -> str | None:
    """First paragraph, minus store boilerplate, cut at a sentence end if it's long."""
    if not text:
        return None
    paragraph = _DESCRIPTION_NOISE.sub("", text).strip().split("\n")[0].strip()
    if len(paragraph) > MAX_DESCRIPTION_CHARS:
        cut = paragraph.rfind(". ", 0, MAX_DESCRIPTION_CHARS)
        paragraph = paragraph[: cut + 1] if cut > 0 else paragraph[:MAX_DESCRIPTION_CHARS] + "…"
    return paragraph or None


def _gamerpic(url: str | None) -> str | None:
    """A full-bleed, sized gamerpic URL.

    Xbox asks for `mode=Padding&background=0xababab`, which shrinks the picture inside a
    grey border; dropping both fills the frame. The image service also rejects (400) the
    raw URL until a size is given.
    """
    if not url:
        return None
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in {"mode", "background"}]
    query += [("w", str(GAMERPIC_SIZE)), ("h", str(GAMERPIC_SIZE))]
    return urlunsplit(parts._replace(query=urlencode(query)))


def store_image(url: str, width: int) -> str:
    """Ask the Microsoft Store image server for a copy `width` pixels wide.

    Unsized store art is the full-resolution original, often several megabytes. Other
    hosts (and URLs that already carry options) are left as they are.
    """
    if STORE_IMAGE_HOST in url and "?" not in url:
        return f"{url.replace('http://', 'https://', 1)}?w={width}"
    return url


def _sized(url: str) -> str:
    return store_image(url, SCREENSHOT_WIDTH)


def _all_devices(title: _Title) -> tuple[str, ...]:
    devices = [*title.devices]
    for product in title.product_ids_with_device_types:
        devices += product.devices
    return tuple(dict.fromkeys(devices))  # de-duplicate, keeping order


def _shown_description(raw: _ModernAchievement | _LegacyAchievement, unlocked: bool) -> str:
    """The "how to unlock" text while locked, the "you did it" text once unlocked.

    Secrets always get the real description: their locked text, if any, is just a
    placeholder ("This is a secret achievement"), and the UI decides whether to show it.
    """
    if unlocked or raw.is_secret:
        return raw.description or raw.locked_description
    return raw.locked_description or raw.description


def _from_modern(raw: _ModernAchievement) -> Achievement:
    unlocked = raw.progress_state == "Achieved"
    return Achievement(
        id=raw.id,
        name=raw.name,
        description=_shown_description(raw, unlocked),
        gamerscore=sum(int(r.value) for r in raw.rewards if r.type == "Gamerscore"),
        is_unlocked=unlocked,
        unlocked_at=_real_unlock_time(raw.progression.time_unlocked) if unlocked else None,
        is_secret=raw.is_secret,
        icon_url=next((m.url for m in raw.media_assets if m.type == "Icon"), None),
        unlocked_by_percent=raw.rarity.current_percentage if raw.rarity else None,
    )


def _from_legacy(raw: _LegacyAchievement, unlocked: _LegacyAchievement | None) -> Achievement:
    return Achievement(
        id=str(raw.id),
        name=raw.name,
        description=_shown_description(raw, unlocked is not None),
        gamerscore=raw.gamerscore,
        is_unlocked=unlocked is not None,
        unlocked_at=_real_unlock_time(unlocked.time_unlocked) if unlocked else None,
        is_secret=raw.is_secret,
        icon_url=(
            LEGACY_ICON_URL.format(title_id=raw.title_id, image_id=raw.image_id)
            if raw.image_id is not None
            else None
        ),
        unlocked_by_percent=raw.rarity.current_percentage if raw.rarity else None,
    )


def _real_unlock_time(value: datetime | None) -> datetime | None:
    return value if value and value >= EARLIEST_REAL_UNLOCK else None
