from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import respx

from achievement_hunter.errors import XboxApiError
from achievement_hunter.models import Generation, PlayOn, Profile, Rarity, TitleProgress
from achievement_hunter.xbox_auth import XboxCredentials
from achievement_hunter.xbox_client import (
    ACHIEVEMENTS_URL,
    PROFILE_URL,
    TITLE_ACHIEVEMENTS_URL,
    TITLE_DETAILS_URL,
    TITLE_HISTORY_URL,
    XboxClient,
    _brief,
    _description,
    _Detail,
    store_image,
)

XUID = "2535"
NEVER = "0001-01-01T00:00:00Z"


def title(title_id: str, generation: Generation) -> TitleProgress:
    return TitleProgress(
        title_id=title_id,
        name="Game",
        generation=generation,
        current_achievements=0,
        total_achievements=0,
        current_gamerscore=0,
        total_gamerscore=0,
        progress_percentage=0,
        last_played=None,
    )


def modern_achievement(id_: str, state: str, unlocked: str = NEVER, **extra: Any) -> dict[str, Any]:
    return {
        "id": id_,
        "name": f"Achievement {id_}",
        "description": "Unlocked description",
        "lockedDescription": "Locked description",
        "progressState": state,
        "progression": {"requirements": [], "timeUnlocked": unlocked},
        "rewards": [{"type": "Gamerscore", "value": "15", "valueType": "Int"}],
        "mediaAssets": [{"name": "icon", "type": "Icon", "url": f"https://img.example/{id_}.png"}],
        "isSecret": False,
        "rarity": {"currentCategory": "Rare", "currentPercentage": 4.12},
        **extra,
    }


def legacy_achievement(id_: int, *, unlocked: bool = False, gamerscore: int = 10) -> dict[str, Any]:
    return {
        "id": id_,
        "titleId": 1297287142,
        "name": f"Legacy {id_}",
        "description": "Unlocked description",
        "lockedDescription": "Locked description",
        "gamerscore": gamerscore,
        "unlocked": unlocked,
        "isSecret": False,
        "imageId": 255,
        "timeUnlocked": "2010-06-01T12:00:00Z" if unlocked else NEVER,
        "rarity": {"currentCategory": "Common", "currentPercentage": 36.57},
    }


@pytest.fixture
def client(http: httpx.Client, credentials: XboxCredentials) -> XboxClient:
    return XboxClient(http, credentials)


@respx.mock
def test_profile(client: XboxClient) -> None:
    route = respx.get(PROFILE_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "profileUsers": [
                    {
                        "id": XUID,
                        "settings": [
                            {"id": "Gamertag", "value": "Tester"},
                            {"id": "Gamerscore", "value": "65900"},
                            {
                                "id": "GameDisplayPicRaw",
                                "value": "https://images-eds-ssl.xboxlive.com/image?url=a%2Bb"
                                "&background=0xababab&mode=Padding&format=png",
                            },
                        ],
                    }
                ]
            },
        )
    )
    assert client.profile() == Profile(
        xuid=XUID,
        gamertag="Tester",
        gamerscore=65900,
        # Full-bleed (no grey padding), sized, with the encoded url param kept intact.
        gamerpic_url="https://images-eds-ssl.xboxlive.com/image?url=a%2Bb&format=png&w=128&h=128",
    )
    assert "GameDisplayPicRaw" in route.calls.last.request.url.params["settings"]
    assert route.calls.last.request.headers["Authorization"] == "XBL3.0 x=uhs123;xsts-token"


@respx.mock
def test_title_history(client: XboxClient) -> None:
    respx.get(TITLE_HISTORY_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "titles": [
                    {
                        "titleId": "111",
                        "name": "Old Game",
                        "displayImage": "https://img.example/box.jpg",
                        "devices": ["Xbox360", "XboxOne", "XboxSeries"],
                        "achievement": {
                            "currentAchievements": 8,
                            "totalAchievements": 44,
                            "currentGamerscore": 150,
                            "totalGamerscore": 1000,
                            "progressPercentage": 15.0,
                            "sourceVersion": 1,
                            "baseGameCount": 1,
                            "baseGameCompleted": 1,
                            "isMythic": True,
                        },
                        "titleHistory": {"lastTimePlayed": "2026-11-30T20:15:00.1230000Z"},
                    },
                    {
                        "titleId": "222",
                        "name": "Sparse Game",
                        "achievement": {"totalGamerscore": 1000},
                    },
                    {
                        "titleId": "333",
                        "name": "Play Anywhere Game",
                        "devices": ["PC"],
                        "achievement": {"totalGamerscore": 1000},
                        "productIdsWithDeviceTypes": [
                            {"productId": "pc", "devices": ["PC"]},
                            {"productId": "xbox", "devices": ["XboxOne", "XboxSeries"]},
                        ],
                    },
                ]
            },
        )
    )
    old, app, anywhere = client.title_history()

    assert old.generation is Generation.XBOX_360
    assert old.image_url == "https://img.example/box.jpg"
    assert old.is_mythic
    assert old.mythic_eligible
    assert not app.is_mythic
    assert not app.mythic_eligible
    assert old.is_backward_compatible
    assert old.play_on is PlayOn.SERIES
    assert app.play_on is PlayOn.UNKNOWN
    # The primary product is the PC one, but the Xbox product makes it console-playable.
    assert anywhere.devices == ("PC", "XboxOne", "XboxSeries")
    assert anywhere.play_on is PlayOn.SERIES
    assert (old.current_achievements, old.total_achievements) == (8, 44)
    assert old.last_played == datetime(2026, 11, 30, 20, 15, 0, 123000, tzinfo=UTC)
    assert app.generation is Generation.MODERN
    assert app.total_achievements == 0
    assert app.last_played is None


@respx.mock
def test_title_history_leaves_out_titles_with_nothing_to_earn(client: XboxClient) -> None:
    respx.get(TITLE_HISTORY_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "titles": [
                    # Halo Waypoint: an Xbox 360 app that titlehub still types as a "Game".
                    {
                        "titleId": "1297287374",
                        "name": "Halo Waypoint",
                        "type": "Game",
                        "achievement": {"totalAchievements": 0, "totalGamerscore": 0},
                    },
                    {"titleId": "444", "name": "No Summary At All"},
                    # Modern titles report totalAchievements as 0; gamerscore still counts.
                    {
                        "titleId": "555",
                        "name": "Modern Game",
                        "achievement": {"totalGamerscore": 1000},
                    },
                    {
                        "titleId": "666",
                        "name": "360 Game",
                        "achievement": {"totalAchievements": 12},
                    },
                ]
            },
        )
    )
    assert [t.name for t in client.title_history()] == ["Modern Game", "360 Game"]


@respx.mock
def test_delisted_360_game_gets_marketplace_box_art(client: XboxClient) -> None:
    respx.get(TITLE_HISTORY_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "titles": [
                    {
                        "titleId": "1161889913",  # NASCAR 09 EU: titlehub has no image
                        "name": "NASCAR® 09 EU",
                        "displayImage": None,
                        "achievement": {"sourceVersion": 1, "totalAchievements": 50},
                    },
                    {
                        "titleId": "222",
                        "name": "Modern Game",
                        "displayImage": None,
                        "achievement": {"totalGamerscore": 1000},
                    },
                ]
            },
        )
    )
    nascar, app = client.title_history()
    assert nascar.image_url == (
        "http://download.xbox.com/content/images/"
        "66acd000-77fe-1000-9115-d80245410879/1033/boxartlg.jpg"
    )
    assert app.image_url is None  # only 360 games are in the old Marketplace


@respx.mock
def test_modern_achievements(client: XboxClient) -> None:
    route = respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "achievements": [
                    modern_achievement("1", "Achieved", "2025-01-27T14:08:17.2890000Z"),
                    modern_achievement("2", "NotStarted"),
                ],
                "pagingInfo": {"continuationToken": None, "totalRecords": 2},
            },
        )
    )
    unlocked, locked = client.achievements(title("999", Generation.MODERN))

    # Contract 4 is the one that includes rarity.
    assert route.calls.last.request.headers["x-xbl-contract-version"] == "4"
    assert "unlockedOnly" not in route.calls.last.request.url.params
    assert unlocked.is_unlocked
    assert unlocked.unlocked_at == datetime(2025, 1, 27, 14, 8, 17, 289000, tzinfo=UTC)
    assert unlocked.description == "Unlocked description"
    assert unlocked.gamerscore == 15
    assert unlocked.icon_url == "https://img.example/1.png"
    assert not locked.is_unlocked
    assert locked.unlocked_at is None
    assert locked.description == "Locked description"
    assert unlocked.unlocked_by_percent == 4.12
    assert unlocked.rarity is Rarity.RARE


@respx.mock
def test_achievement_without_rarity(client: XboxClient) -> None:
    respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200, json={"achievements": [modern_achievement("1", "NotStarted", rarity=None)]}
        )
    )
    [achievement] = client.achievements(title("999", Generation.MODERN))
    assert achievement.unlocked_by_percent is None
    assert achievement.rarity is None


@respx.mock
def test_modern_unlocked_achievements_asks_for_unlocked_only(client: XboxClient) -> None:
    route = respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={"achievements": [modern_achievement("1", "Achieved", "2025-01-27T14:08:17Z")]},
        )
    )
    [achievement] = client.unlocked_achievements(title("999", Generation.MODERN))
    request = route.calls.last.request
    assert request.url.params["unlockedOnly"] == "true"
    assert request.headers["x-xbl-contract-version"] == "4"
    assert achievement.is_unlocked
    assert achievement.unlocked_by_percent == 4.12


@respx.mock
def test_xbox_360_unlocked_achievements_is_one_request(client: XboxClient) -> None:
    full_list = respx.get(TITLE_ACHIEVEMENTS_URL.format(xuid=XUID))
    unlocked_route = respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200, json={"achievements": [legacy_achievement(2, unlocked=True)]}
        )
    )
    [achievement] = client.unlocked_achievements(title("111", Generation.XBOX_360))
    assert not full_list.called
    assert unlocked_route.calls.last.request.headers["x-xbl-contract-version"] == "3"
    assert achievement.is_unlocked
    assert achievement.unlocked_at == datetime(2010, 6, 1, 12, tzinfo=UTC)
    assert achievement.unlocked_by_percent == 36.57
    assert achievement.rarity is Rarity.COMMON


@respx.mock
def test_locked_secret_keeps_its_real_description(client: XboxClient) -> None:
    respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200,
            json={
                "achievements": [
                    modern_achievement(
                        "1",
                        "NotStarted",
                        isSecret=True,
                        lockedDescription="This is a secret achievement.",
                    )
                ]
            },
        )
    )
    [secret] = client.achievements(title("999", Generation.MODERN))
    assert secret.is_secret
    assert secret.description == "Unlocked description"


@respx.mock
def test_modern_achievements_follow_continuation_token(client: XboxClient) -> None:
    route = respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        side_effect=[
            httpx.Response(
                200,
                json={
                    "achievements": [modern_achievement("1", "NotStarted")],
                    "pagingInfo": {"continuationToken": "page2"},
                },
            ),
            httpx.Response(
                200,
                json={
                    "achievements": [modern_achievement("2", "NotStarted")],
                    "pagingInfo": {"continuationToken": None},
                },
            ),
        ]
    )
    assert [a.id for a in client.achievements(title("999", Generation.MODERN))] == ["1", "2"]
    assert route.calls.last.request.url.params["continuationToken"] == "page2"


@respx.mock
def test_xbox_360_achievements_merge_unlocked_into_full_list(client: XboxClient) -> None:
    # /titleachievements lists all achievements but never marks them unlocked.
    respx.get(TITLE_ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200, json={"achievements": [legacy_achievement(1), legacy_achievement(2)]}
        )
    )
    unlocked_route = respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(
            200, json={"achievements": [legacy_achievement(2, unlocked=True)]}
        )
    )

    first, second = client.achievements(title("111", Generation.XBOX_360))

    # Contract 3 is the one that includes rarity.
    assert unlocked_route.calls.last.request.headers["x-xbl-contract-version"] == "3"
    assert first.unlocked_by_percent == 36.57  # locked ones get rarity too
    assert not first.is_unlocked
    assert first.description == "Locked description"
    assert second.is_unlocked
    assert second.unlocked_at == datetime(2010, 6, 1, 12, tzinfo=UTC)
    assert second.gamerscore == 10
    assert second.icon_url == "https://image-ssl.xboxlive.com/global/t.4d5307e6/ach/0/ff"


@respx.mock
def test_http_error_raises_xbox_api_error(client: XboxClient) -> None:
    respx.get(PROFILE_URL.format(xuid=XUID)).mock(return_value=httpx.Response(503))
    with pytest.raises(XboxApiError) as excinfo:
        client.profile()
    assert excinfo.value.status_code == 503


@respx.mock
def test_placeholder_unlock_dates_mean_unknown_time(client: XboxClient) -> None:
    offline_unlock = {
        **legacy_achievement(1, unlocked=True),
        "timeUnlocked": "1753-01-01T00:00:00Z",
    }
    respx.get(TITLE_ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(200, json={"achievements": [legacy_achievement(1)]})
    )
    respx.get(ACHIEVEMENTS_URL.format(xuid=XUID)).mock(
        return_value=httpx.Response(200, json={"achievements": [offline_unlock]})
    )
    (achievement,) = client.achievements(title("111", Generation.XBOX_360))
    assert achievement.is_unlocked
    assert achievement.unlocked_at is None


@respx.mock
def test_title_details_prefers_short_description_and_first_screenshot(
    client: XboxClient,
) -> None:
    shot = "http://store-images.s-microsoft.com/image/apps.1.shot"
    respx.get(TITLE_DETAILS_URL.format(xuid=XUID, title_id="1")).mock(
        return_value=httpx.Response(
            200,
            json={
                "titles": [
                    {
                        "detail": {
                            "shortDescription": "A brief blurb about the game.",
                            "description": "Long.\nMore.",
                        },
                        "images": [
                            {"type": "BoxArt", "url": "http://img.example/box"},
                            {"type": "Screenshot", "url": shot},
                            {"type": "Screenshot", "url": "http://img.example/second"},
                        ],
                    }
                ]
            },
        )
    )
    details = client.title_details("1")
    assert details.description == "A brief blurb about the game."
    assert details.screenshot_url == (
        "https://store-images.s-microsoft.com/image/apps.1.shot?w=1600"
    )


@respx.mock
def test_title_details_for_delisted_360_game(client: XboxClient) -> None:
    respx.get(TITLE_DETAILS_URL.format(xuid=XUID, title_id="1")).mock(
        return_value=httpx.Response(
            200,
            json={
                "titles": [
                    {
                        "detail": {
                            "description": "The Games on Demand version supports English. "
                            "Explore the open world of Skyrim.\nBuy now."
                        },
                        "images": [{"type": "WideBackgroundImage", "url": "http://img.example/bg"}],
                    }
                ]
            },
        )
    )
    details = client.title_details("1")
    assert details.description == "Explore the open world of Skyrim."
    assert details.screenshot_url is None


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (None, None),
        ("", None),
        ("One. Two.", "One. Two."),
        ("A" * 450, "A" * 400 + "…"),
        ("Short sentence. " + "x" * 450, "Short sentence."),
        (
            "Race with NASCAR 09.  Some multi-player functionalities may no longer be supported.",
            "Race with NASCAR 09.",
        ),
    ],
)
def test_brief(text: str | None, expected: str | None) -> None:
    assert _brief(text) == expected


@pytest.mark.parametrize(
    ("short", "full", "expected"),
    [
        ("Sniper: Ghost Warrior", "Take aim in a jungle war.", "Take aim in a jungle war."),
        ("Microsoft Game Studios", "Microsoft Game Studios", None),
        (None, None, None),
    ],
)
def test_placeholder_descriptions_are_skipped(
    short: str | None, full: str | None, expected: str | None
) -> None:
    detail = _Detail(short_description=short, description=full)
    assert _description("Sniper: Ghost Warrior", detail) == expected


def test_store_image_asks_for_a_width() -> None:
    art = "http://store-images.s-microsoft.com/image/apps.1.abc"
    assert store_image(art, 480) == "https://store-images.s-microsoft.com/image/apps.1.abc?w=480"
    # Other hosts, and URLs that already carry options, are left alone.
    other = "http://images-eds.xboxlive.com/image?url=abc"
    assert store_image(other, 480) == other
    assert store_image(f"{art}?w=1600", 480) == f"{art}?w=1600"
