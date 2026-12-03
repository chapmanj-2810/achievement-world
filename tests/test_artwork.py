import json
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx

from achievement_hunter.artwork import (
    MISS_TTL_SECONDS,
    MS_PRODUCTS_URL,
    MS_SEARCH_URL,
    STEAM_DETAILS_URL,
    STEAM_SEARCH_URL,
    WIKIPEDIA_API_URL,
    ScreenshotFinder,
    match_store_title,
)
from achievement_hunter.xbox_client import legacy_marketplace_image

WIKI_MEDIA = "https://en.wikipedia.org/api/rest_v1/page/media-list/"
EN_SHOT = "//upload.wikimedia.org/wikipedia/en/1/1e/Forza_gameplay.jpg"


@pytest.mark.parametrize(
    ("game", "candidate", "re_release"),
    [
        ("Skyrim", "The Elder Scrolls V: Skyrim Special Edition (PC)", True),
        ("Tomb Raider", "Tomb Raider: Definitive Edition", True),
        ("Bulletstorm™", "Bulletstorm: Full Clip Edition", True),
        ("Batman: Arkham Asylum", "Batman: Arkham Asylum Game of the Year Edition", True),
        ("Red Faction: Guerrilla", "Red Faction Guerrilla Steam Edition", True),
        ("L.A. Noire", "L.A. Noire", False),
    ],
)
def test_matches_same_game(game: str, candidate: str, re_release: bool) -> None:
    match = match_store_title(game, candidate)
    assert match is not None
    assert match.is_re_release is re_release


@pytest.mark.parametrize(
    ("game", "candidate"),
    [
        ("Homefront", "Homefront®: The Revolution"),  # sequel
        ("Tomb Raider", "Shadow of the Tomb Raider"),
        ("Forza Motorsport 2", "Forza Motorsport Deluxe Edition"),
        ("Skyrim", "Skyrim Special Edition + Fallout 4 G.O.T.Y Bundle"),
        ("Tomb Raider", "Tomb Raider: Definitive Survivor Trilogy"),
        ("LEGO Marvel", "LEGO® Marvel Super Heroes 2 - Runaways"),
    ],
)
def test_rejects_different_games(game: str, candidate: str) -> None:
    assert match_store_title(game, candidate) is None


def ms_search(*titles: tuple[str, str]) -> dict[str, Any]:
    return {"Payload": {"SearchResults": [{"ProductId": pid, "Title": t} for pid, t in titles]}}


def no_results() -> None:
    respx.get(MS_SEARCH_URL).mock(return_value=httpx.Response(200, json=ms_search()))
    respx.get(STEAM_SEARCH_URL).mock(return_value=httpx.Response(200, json={"items": []}))


def wikipedia_page(title: str, images: list[str]) -> None:
    respx.get(WIKIPEDIA_API_URL).mock(
        return_value=httpx.Response(
            200, json={"query": {"pages": {"1": {"title": title, "pageprops": {}}}}}
        )
    )
    respx.get(WIKI_MEDIA + title.replace(" ", "_")).mock(
        return_value=httpx.Response(
            200,
            json={
                "items": [
                    {
                        "type": "image",
                        "title": f"File:{src.rsplit('/', 1)[-1]}",
                        "srcset": [{"src": src}],
                    }
                    for src in images
                ]
            },
        )
    )


@pytest.fixture
def finder(tmp_path: Path) -> ScreenshotFinder:
    return ScreenshotFinder(httpx.Client(), tmp_path / "cache.json", sleep=lambda _: None)


@respx.mock
def test_microsoft_store_re_release(finder: ScreenshotFinder) -> None:
    respx.get(MS_SEARCH_URL).mock(
        return_value=httpx.Response(
            200,
            json=ms_search(
                ("BUNDLE", "Skyrim Special Edition + Fallout 4 Bundle"),
                ("SSE", "The Elder Scrolls V: Skyrim Special Edition"),
            ),
        )
    )
    respx.get(MS_PRODUCTS_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "Products": [
                    {
                        "MarketProperties": [{"OriginalReleaseDate": "2016-10-27T00:00:00Z"}],
                        "LocalizedProperties": [
                            {
                                "Images": [
                                    {"ImagePurpose": "BoxArt", "Uri": "//store-images/box"},
                                    {"ImagePurpose": "Screenshot", "Uri": "//store-images/shot"},
                                ]
                            }
                        ],
                    }
                ]
            },
        )
    )
    assert finder.find("Skyrim") == "https://store-images/shot?w=1600"


@respx.mock
def test_steam_skips_newer_game_with_the_same_name(finder: ScreenshotFinder) -> None:
    respx.get(MS_SEARCH_URL).mock(return_value=httpx.Response(200, json=ms_search()))
    respx.get(STEAM_SEARCH_URL).mock(
        return_value=httpx.Response(200, json={"items": [{"id": 9, "name": "Game Room"}]})
    )
    respx.get(STEAM_DETAILS_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "9": {
                    "data": {
                        "release_date": {"date": "4 Mar, 2025"},
                        "screenshots": [{"path_full": "https://steam/new-game.jpg"}],
                    }
                }
            },
        )
    )
    wikipedia_page("Game Room", [])
    assert finder.find("Game Room") is None


@respx.mock
def test_steam_original_release(finder: ScreenshotFinder) -> None:
    respx.get(MS_SEARCH_URL).mock(return_value=httpx.Response(200, json=ms_search()))
    respx.get(STEAM_SEARCH_URL).mock(
        return_value=httpx.Response(200, json={"items": [{"id": 1, "name": "L.A. Noire"}]})
    )
    respx.get(STEAM_DETAILS_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "1": {
                    "data": {
                        "release_date": {"date": "8 Nov, 2011"},
                        "screenshots": [{"path_full": "https://steam/la-noire.jpg"}],
                    }
                }
            },
        )
    )
    assert finder.find("L.A. Noire") == "https://steam/la-noire.jpg"


@respx.mock
def test_wikipedia_uses_non_free_screenshot_not_commons_photos(finder: ScreenshotFinder) -> None:
    no_results()
    wikipedia_page(
        "Forza Motorsport 2",
        [
            "//upload.wikimedia.org/wikipedia/en/a/a1/Forza2_cover.jpg",  # lead image
            "//upload.wikimedia.org/wikipedia/commons/b/b2/Developer_photo.jpg",  # free photo
            "//upload.wikimedia.org/wikipedia/en/c/c3/Forza_logo.png",
            EN_SHOT,
        ],
    )
    assert finder.find("Forza Motorsport 2") == f"https:{EN_SHOT}"


@respx.mock
def test_results_and_misses_are_cached(tmp_path: Path) -> None:
    no_results()
    wikipedia_page("Wheelman", [])
    now = [1000.0]
    path = tmp_path / "cache.json"
    finder = ScreenshotFinder(httpx.Client(), path, clock=lambda: now[0])
    assert finder.find("Wheelman") is None
    calls = respx.calls.call_count

    # A fresh finder reads the cache from disk; no new requests within the miss TTL.
    again = ScreenshotFinder(httpx.Client(), path, clock=lambda: now[0])
    assert again.find("Wheelman") is None
    assert respx.calls.call_count == calls

    now[0] += MISS_TTL_SECONDS + 1
    again.find("Wheelman")
    assert respx.calls.call_count > calls


@respx.mock
def test_rate_limit_is_not_cached_as_a_miss(finder: ScreenshotFinder, tmp_path: Path) -> None:
    respx.get(MS_SEARCH_URL).mock(return_value=httpx.Response(429))
    assert finder.find("FIFA 14") is None
    assert not (tmp_path / "cache.json").exists()


@respx.mock
def test_short_retry_after_is_honoured(tmp_path: Path) -> None:
    slept: list[float] = []
    no_results()
    respx.get(WIKIPEDIA_API_URL).mock(
        side_effect=[
            httpx.Response(429, headers={"retry-after": "2"}),
            httpx.Response(
                200, json={"query": {"pages": {"1": {"title": "PGR 4", "pageprops": {}}}}}
            ),
        ]
    )
    respx.get(WIKI_MEDIA + "PGR_4").mock(
        return_value=httpx.Response(
            200,
            json={
                "items": [
                    {"type": "image", "title": "File:cover.jpg", "srcset": [{"src": "//x/en/c"}]},
                    {"type": "image", "title": "File:London.jpg", "srcset": [{"src": EN_SHOT}]},
                ]
            },
        )
    )
    finder = ScreenshotFinder(httpx.Client(), tmp_path / "c.json", sleep=slept.append)
    assert finder.find("PGR 4") == f"https:{EN_SHOT}"
    assert slept == [2.0]


@respx.mock
def test_a_failing_source_falls_through_to_the_next(finder: ScreenshotFinder) -> None:
    respx.get(MS_SEARCH_URL).mock(return_value=httpx.Response(400))
    respx.get(STEAM_SEARCH_URL).mock(return_value=httpx.Response(200, json={"items": []}))
    wikipedia_page("Kinect Sports", ["//x/en/cover.png", EN_SHOT])
    assert finder.find("Kinect Sports") == f"https:{EN_SHOT}"


@respx.mock
def test_marketplace_background_is_checked_and_cached(tmp_path: Path) -> None:
    url = legacy_marketplace_image("1161889913", "background.jpg")
    assert url.endswith("/66acd000-77fe-1000-9115-d80245410879/1033/background.jpg")
    route = respx.head(url).mock(
        return_value=httpx.Response(200, headers={"content-length": "123267"})
    )
    finder = ScreenshotFinder(httpx.Client(), tmp_path / "c.json")
    assert finder.marketplace_background("1161889913") == url
    assert finder.marketplace_background("1161889913") == url
    assert route.call_count == 1


@respx.mock
def test_missing_marketplace_background(finder: ScreenshotFinder) -> None:
    respx.head(legacy_marketplace_image("1", "background.jpg")).mock(
        return_value=httpx.Response(404)
    )
    assert finder.marketplace_background("1") is None


@respx.mock
def test_nearly_empty_marketplace_background_is_skipped(finder: ScreenshotFinder) -> None:
    # Skyrim's is black but for a small logo: 16 KB, against 47 KB+ for real artwork.
    respx.head(legacy_marketplace_image("1112737766", "background.jpg")).mock(
        return_value=httpx.Response(200, headers={"content-length": "16192"})
    )
    assert finder.marketplace_background("1112737766") is None


@respx.mock
def test_marketplace_background_of_unknown_size_is_trusted(finder: ScreenshotFinder) -> None:
    url = legacy_marketplace_image("1", "background.jpg")
    respx.head(url).mock(return_value=httpx.Response(200))
    assert finder.marketplace_background("1") == url


def test_backgrounds_kept_by_earlier_versions_are_checked_again(tmp_path: Path) -> None:
    path = tmp_path / "c.json"
    stale = legacy_marketplace_image("1112737766", "background.jpg")
    path.write_text(json.dumps({"xbox360:1112737766": {"url": stale, "at": 0}}))
    with respx.mock:
        route = respx.head(stale).mock(
            return_value=httpx.Response(200, headers={"content-length": "16192"})
        )
        assert ScreenshotFinder(httpx.Client(), path).marketplace_background("1112737766") is None
        assert route.called
