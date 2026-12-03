"""Find banner artwork for games Xbox has no store images for.

Xbox 360 games that are no longer sold have no current store listing, so titlehub
returns no screenshots for them. `marketplace_background` asks the old Xbox 360
Marketplace image store first: official art, matched by title ID, so always the right
game. A few of those backgrounds are nearly empty (Skyrim's is black with a small logo),
so tiny files are skipped. Failing that, `find` searches by name, in order:

1. Microsoft Store: a remaster or PC release of the same game (e.g. Skyrim Special Edition).
2. Steam: a PC release (e.g. L.A. Noire, Batman: Arkham Asylum GOTY Edition).
3. English Wikipedia: the gameplay screenshot most game articles carry.

Name matching is deliberately strict: a wrong game's screenshot is worse than none.
Results, including misses, are cached on disk so each game is only looked up once in a
while.
"""

import json
import logging
import re
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from achievement_hunter.xbox_client import legacy_marketplace_image

logger = logging.getLogger(__name__)

MS_SEARCH_URL = "https://storeedgefd.dsx.mp.microsoft.com/v9.0/search"
MS_PRODUCTS_URL = "https://displaycatalog.mp.microsoft.com/v7.0/products"
STEAM_SEARCH_URL = "https://store.steampowered.com/api/storesearch/"
STEAM_DETAILS_URL = "https://store.steampowered.com/api/appdetails"
WIKIPEDIA_API_URL = "https://en.wikipedia.org/w/api.php"
WIKIPEDIA_MEDIA_URL = "https://en.wikipedia.org/api/rest_v1/page/media-list/{title}"

DEFAULT_CACHE_PATH = Path.home() / ".cache" / "achievement-hunter" / "screenshots.json"
MISS_TTL_SECONDS = 30 * 24 * 3600
SCREENSHOT_WIDTH = 1600
# An exact-name match to a newer release is usually a different game that happens to share
# the name (Steam's 2025 "Game Room"). Re-releases are fine: they carry an edition suffix.
LATEST_ORIGINAL_RELEASE_YEAR = 2015
# 360 Marketplace backgrounds are 1280x720 JPEGs, 47-150 KB when they show real artwork.
# Skyrim's, black but for a small logo, is 16 KB: anything this small isn't worth showing.
MIN_MARKETPLACE_BACKGROUND_BYTES = 30_000
# Wikipedia rate-limits anonymous clients but usually only asks for a couple of seconds.
MAX_RETRY_AFTER_SECONDS = 5

_EDITION_WORDS = (
    r"(?:special|definitive|complete|anniversary|deluxe|ultimate|enhanced|gold|"
    r"game of the year|goty|full clip|director'?s cut|collector'?s|standard|premium|steam)"
)
_EDITION_SUFFIX = re.compile(
    rf"\s*(?:[:\-\u2013]\s*)?(?:(?:the\s+)?{_EDITION_WORDS}\s+edition|remastered|goty)\s*$"
)
_NOT_A_GAME = re.compile(
    r"bundle|upgrade|season pass|\bdlc\b|\bpack\b|soundtrack|trilogy|collection|\+|\bdemo\b|"
    r"dedicated server|\bsdk\b",
    re.IGNORECASE,
)
_PLATFORM_SUFFIX = re.compile(r"\((?:pc|xbox[^)]*|windows[^)]*|classic)\)", re.IGNORECASE)
_NOT_A_SCREENSHOT = re.compile(r"logo|cover|box", re.IGNORECASE)


def _normalise(name: str) -> str:
    name = re.sub(r"[™®©]", "", name)
    name = _PLATFORM_SUFFIX.sub("", name)
    return name.replace("\u2019", "'").lower().strip()  # curly apostrophe -> straight


def _strip_editions(name: str) -> str:
    while (shorter := _EDITION_SUFFIX.sub("", name).strip()) != name:
        name = shorter
    return name


def _words(text: str) -> list[str]:
    return re.sub(r"[^a-z0-9]+", " ", text).split()


@dataclass(frozen=True, slots=True)
class _Match:
    is_re_release: bool  # matched only after stripping "Special Edition" etc.


def match_store_title(game: str, candidate: str) -> _Match | None:
    """Whether a store listing is the same game as `game` (or a re-release of it).

    The candidate may add a franchise prefix ("The Elder Scrolls V: Skyrim") but not a
    subtitle ("Homefront: The Revolution" is a sequel, not Homefront).
    """
    if _NOT_A_GAME.search(candidate):
        return None
    wanted = _words(_strip_editions(_normalise(game)))
    plain = _normalise(candidate)
    core = _strip_editions(plain)
    for text in (core, core.rsplit(":", 1)[-1]):
        if _words(text) == wanted:
            return _Match(is_re_release=core != plain)
    return None


def _year(text: str | None) -> int | None:
    found = re.search(r"\b(19|20)\d{2}\b", text or "")
    return int(found.group()) if found else None


def _acceptable_release(match: _Match, release_date: str | None) -> bool:
    if match.is_re_release:
        return True
    year = _year(release_date)
    return year is None or year <= LATEST_ORIGINAL_RELEASE_YEAR


class RateLimitedError(Exception):
    """A source asked us to slow down; try again later rather than caching a miss."""


class ScreenshotFinder:
    def __init__(
        self,
        http: httpx.Client,
        cache_path: Path = DEFAULT_CACHE_PATH,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._http = http
        self._cache_path = cache_path
        self._clock = clock
        self._sleep = sleep
        self._lock = threading.Lock()
        self._cache: dict[str, dict[str, Any]] = self._load_cache()

    def marketplace_background(self, title_id: str) -> str | None:
        """The Xbox 360 Marketplace's official 1280x720 background for a 360 game, unless
        it's missing or nearly empty."""
        url = legacy_marketplace_image(title_id, "background.jpg")
        # "-v2": earlier versions kept nearly empty backgrounds, so check them all again.
        return self._cached(
            f"xbox360-v2:{title_id}", lambda: url if self._worth_showing(url) else None
        )

    def find(self, game: str) -> str | None:
        """A screenshot found by searching other stores and Wikipedia for the game's name."""
        return self._cached(_normalise(game), lambda: self._search(game))

    def _cached(self, key: str, lookup: Callable[[], str | None]) -> str | None:
        with self._lock:
            cached = self._cache.get(key)
        if cached and (cached["url"] or self._clock() - cached["at"] < MISS_TTL_SECONDS):
            url: str | None = cached["url"]
            return url
        try:
            url = lookup()
        except RateLimitedError:
            logger.info("Artwork lookup %r was rate limited; will retry later", key)
            return None
        with self._lock:
            self._cache[key] = {"url": url, "at": self._clock()}
            self._save_cache()
        return url

    def _worth_showing(self, url: str) -> bool:
        response = self._http.head(url)
        if response.status_code == 429:
            raise RateLimitedError(url)
        try:
            size = int(response.headers["content-length"])
        except (KeyError, ValueError):
            size = None  # unknown size: trust it
        return response.is_success and (size is None or size >= MIN_MARKETPLACE_BACKGROUND_BYTES)

    def _search(self, game: str) -> str | None:
        for source in (self._microsoft_store, self._steam, self._wikipedia):
            try:
                url = source(game)
            except RateLimitedError:
                raise
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                logger.warning("Screenshot source failed for %r", game, exc_info=True)
                continue
            if url:
                return url
        return None

    # --- Sources -------------------------------------------------------------

    def _microsoft_store(self, game: str) -> str | None:
        results = self._json(
            MS_SEARCH_URL,
            {"market": "GB", "locale": "en-GB", "query": _normalise(game), "mediaType": "games"},
        )
        for product_id, title in _store_products(results):
            match = match_store_title(game, title)
            if not match:
                continue
            body = self._json(
                MS_PRODUCTS_URL, {"bigIds": product_id, "market": "GB", "languages": "en-GB"}
            )
            product = body["Products"][0]
            released = (product.get("MarketProperties") or [{}])[0].get("OriginalReleaseDate")
            if not _acceptable_release(match, released):
                continue
            for image in product["LocalizedProperties"][0].get("Images", []):
                if image.get("ImagePurpose") == "Screenshot":
                    return f"https:{image['Uri']}?w={SCREENSHOT_WIDTH}"
        return None

    def _steam(self, game: str) -> str | None:
        results = self._json(
            STEAM_SEARCH_URL, {"term": _normalise(game), "cc": "gb", "l": "english"}
        )
        for item in results.get("items", []):
            match = match_store_title(game, item["name"])
            if not match:
                continue
            app_id = str(item["id"])
            details = self._json(STEAM_DETAILS_URL, {"appids": app_id, "l": "english"})
            data = details.get(app_id, {}).get("data") or {}
            if not _acceptable_release(match, (data.get("release_date") or {}).get("date")):
                continue
            screenshots = data.get("screenshots") or []
            if screenshots:
                url: str = screenshots[0]["path_full"]
                return url
        return None

    def _wikipedia(self, game: str) -> str | None:
        title = self._wikipedia_article(game)
        if not title:
            return None
        media = self._json(WIKIPEDIA_MEDIA_URL.format(title=quote(title.replace(" ", "_"))))
        images = [i for i in media.get("items", []) if i.get("type") == "image"]
        # Skip the lead image (the cover). Game screenshots are non-free, so Wikipedia
        # hosts them on English Wikipedia itself; free photos of people, places and
        # events live on Commons, which filters those out.
        for image in images[1:]:
            name = image.get("title", "")
            sources = image.get("srcset") or []
            if not sources or _NOT_A_SCREENSHOT.search(name):
                continue
            src: str = sources[-1]["src"]
            if re.search(r"\.(jpe?g|png)$", name, re.IGNORECASE) and "/wikipedia/en/" in src:
                return f"https:{src}" if src.startswith("//") else src
        return None

    def _wikipedia_article(self, game: str) -> str | None:
        name = re.sub(r"[™®©]", "", game).strip()
        for candidate in (f"{name} (video game)", name):
            body = self._json(
                WIKIPEDIA_API_URL,
                {
                    "action": "query",
                    "titles": candidate,
                    "redirects": "1",
                    "prop": "pageprops",
                    "format": "json",
                },
            )
            for page in body["query"]["pages"].values():
                if "missing" not in page and "disambiguation" not in page.get("pageprops", {}):
                    title: str = page["title"]
                    return title
        return None

    # --- Plumbing ------------------------------------------------------------

    def _json(self, url: str, params: dict[str, str] | None = None) -> Any:
        response = self._http.get(url, params=params)
        if response.status_code == 429:
            wait = _retry_after(response)
            if wait is None or wait > MAX_RETRY_AFTER_SECONDS:
                raise RateLimitedError(url)
            self._sleep(wait)
            response = self._http.get(url, params=params)
            if response.status_code == 429:
                raise RateLimitedError(url)
        response.raise_for_status()
        return response.json()

    def _load_cache(self) -> dict[str, dict[str, Any]]:
        try:
            data: dict[str, dict[str, Any]] = json.loads(self._cache_path.read_text())
            return data
        except (OSError, ValueError):
            return {}

    def _save_cache(self) -> None:
        try:
            self._cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._cache, indent=1, sort_keys=True))
            tmp.replace(self._cache_path)
        except OSError:
            logger.warning("Couldn't save screenshot cache", exc_info=True)


def _retry_after(response: httpx.Response) -> float | None:
    try:
        return float(response.headers["retry-after"])
    except (KeyError, ValueError):
        return None


def _store_products(results: Any) -> Iterator[tuple[str, str]]:
    """(ProductId, Title) pairs from a Microsoft Store search response, in result order."""
    if isinstance(results, dict):
        if "ProductId" in results and "Title" in results:
            yield results["ProductId"], results["Title"]
        for value in results.values():
            yield from _store_products(value)
    elif isinstance(results, list):
        for value in results:
            yield from _store_products(value)
