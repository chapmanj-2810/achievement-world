import json
import re
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from achievement_hunter.errors import AuthError, XboxApiError
from achievement_hunter.hall_of_fame import HallOfFameStore
from achievement_hunter.microsoft_auth import DeviceCode, DeviceLoginStatus
from achievement_hunter.models import (
    Achievement,
    Generation,
    Profile,
    TitleDetails,
    TitleProgress,
    format_percent,
)
from achievement_hunter.web.app import (
    GAME_ART_WIDTH,
    OVERVIEW_CACHE_SECONDS,
    TILE_ART_WIDTH,
    create_app,
)

ORIGIN = {"origin": "http://localhost"}
ICON = re.compile(
    r'<svg class="icon[^"]*" (?:role="img" aria-label="([^"]+)"|aria-hidden="true")'
    r' focusable="false"><use href="[^"]*/static/icons\.svg#([\w-]+)"></use></svg>'
)


def page(client: TestClient, path: str) -> str:
    """The page's HTML with each icon shown as [name], or [name:label] if it has a label."""
    html = client.get(path).text
    return ICON.sub(lambda m: f"[{m[2]}:{m[1]}]" if m[1] else f"[{m[2]}]", html)


def make_title(
    title_id: str,
    name: str,
    current: int,
    total: int,
    *,
    mythic: bool = False,
    devices: tuple[str, ...] = ("Xbox360", "XboxOne", "XboxSeries"),
) -> TitleProgress:
    return TitleProgress(
        title_id=title_id,
        name=name,
        generation=Generation.XBOX_360,
        current_achievements=current,
        total_achievements=total,
        current_gamerscore=current * 10,
        total_gamerscore=total * 10,
        progress_percentage=100 * current / total,
        last_played=datetime(2026, 11, 30, tzinfo=UTC),
        image_url="https://img.example/box.jpg",
        is_mythic=mythic,
        mythic_eligible=True,
        devices=devices,
    )


# Borderlands 2 is Mythic without 100%: DLC achievements don't count towards Mythic.
TITLES = [
    make_title("1", "Borderlands 2", 56, 69, mythic=True),
    make_title("2", "Serious Sam HD", 12, 12, mythic=True, devices=("Xbox360",)),
    make_title("3", "Halo 3", 10, 50),
]
ACHIEVEMENTS = [
    Achievement(
        "a", "Locked one", "Do the thing", 20, False, None, False, unlocked_by_percent=41.43
    ),
    Achievement("b", "Hidden", "Spoiler!", 10, False, None, True, unlocked_by_percent=0.35),
    Achievement(
        "c",
        "Got it",
        "Did it",
        5,
        True,
        datetime(2024, 3, 1, tzinfo=UTC),
        False,
        unlocked_by_percent=4.12,
    ),
]


def unlocked(id_: str, name: str, percent: float | None) -> Achievement:
    return Achievement(id_, name, "", 10, True, None, False, unlocked_by_percent=percent)


# What each game's unlocked-only request returns, for the rarest-achievements showcase.
UNLOCKED = {
    "1": [
        unlocked("1a", "Borderlands common", 50.0),
        unlocked("1b", "Borderlands rare", 2.5),
        unlocked("1c", "Borderlands third rarest", 3.0),
        unlocked("1d", "Borderlands rarest", 0.8),
    ],
    "2": [unlocked("2a", "Serious ultra rare", 0.42), unlocked("2b", "No rarity data", None)],
    "3": [unlocked("3a", "Halo rare", 7.0)],
}


class FakeClient:
    def __init__(self, backend: "FakeBackend") -> None:
        self.backend = backend

    def profile(self) -> Profile:
        self.backend.calls.append("profile")
        if self.backend.while_fetching_profile:
            self.backend.while_fetching_profile()
        if self.backend.fail_with:
            raise self.backend.fail_with
        return Profile(
            xuid="1",
            gamertag="Tester",
            gamerscore=65900,
            gamerpic_url=self.backend.gamerpic_url,
        )

    def title_history(self) -> list[TitleProgress]:
        self.backend.calls.append("title_history")
        return TITLES

    def achievements(self, title: TitleProgress) -> list[Achievement]:
        self.backend.calls.append(f"achievements:{title.title_id}")
        return ACHIEVEMENTS

    def unlocked_achievements(self, title: TitleProgress) -> list[Achievement]:
        self.backend.calls.append(f"unlocked:{title.title_id}")
        if title.title_id in self.backend.unlocked_errors:
            raise XboxApiError("https://achievements.example", 500)
        return UNLOCKED[title.title_id]

    def title_details(self, title_id: str) -> TitleDetails:
        self.backend.calls.append(f"details:{title_id}")
        if self.backend.details_error:
            raise self.backend.details_error
        return self.backend.details


class FakeBackend:
    def __init__(self, signed_in: bool = True) -> None:
        self.signed_in = signed_in
        self.calls: list[str] = []
        self.fail_with: Exception | None = None
        self.details = TitleDetails(
            description="Shoot and loot.", screenshot_url="https://img.example/shot.jpg"
        )
        self.details_error: Exception | None = None
        self.gamerpic_url: str | None = "https://img.example/gamerpic.png"
        self.poll_results: list[DeviceLoginStatus | Exception] = []
        self.unlocked_errors: set[str] = set()
        self.while_fetching_profile: Callable[[], None] | None = None

    def is_signed_in(self) -> bool:
        return self.signed_in

    def client(self) -> FakeClient:
        return FakeClient(self)

    def start_device_login(self) -> DeviceCode:
        return DeviceCode(
            user_code="ABCD1234",
            device_code="dev",
            verification_uri="https://www.microsoft.com/link",
        )

    def poll_device_login(self, code: DeviceCode) -> DeviceLoginStatus:
        result = self.poll_results.pop(0)
        if isinstance(result, Exception):
            raise result
        if result is DeviceLoginStatus.COMPLETE:
            self.signed_in = True
        return result

    def sign_out(self) -> None:
        self.signed_in = False


@pytest.fixture
def backend() -> FakeBackend:
    return FakeBackend()


@pytest.fixture
def client(backend: FakeBackend) -> TestClient:
    return TestClient(create_app(backend), base_url="http://localhost", follow_redirects=False)


def test_signed_out_redirects_to_login(backend: FakeBackend, client: TestClient) -> None:
    backend.signed_in = False
    for path in ["/", "/profile", "/games/1"]:
        response = client.get(path)
        assert response.status_code == 303
        assert response.headers["location"] == "/login"


def test_games_page(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    html = response.text
    assert "Tester" in html
    assert '<h1 id="games-heading">Your games</h1>' in html
    assert "Borderlands 2" in html
    assert "[check]Completed" in page(client, "/")  # Serious Sam is 100%
    assert 'href="/games/1"' in html


def test_profile_page_has_stats_showcase_and_hall_of_fame(client: TestClient) -> None:
    html = page(client, "/profile")
    assert "<title>Tester · Achievement Hunter</title>" in html
    assert "65,900" in html
    assert "Your rarest achievements" in html
    assert "Hall of fame" in html
    assert "data-picker" in html
    assert "data-grid" not in html  # the games live on their own page


def test_games_page_leaves_stats_showcase_and_hall_of_fame_to_the_profile(
    client: TestClient,
) -> None:
    html = page(client, "/")
    assert 'class="kpis"' not in html
    assert "data-showcase" not in html
    assert "data-hall-of-fame" not in html
    assert "data-picker" not in html


def test_top_bar_links_profile_and_games(client: TestClient) -> None:
    games = page(client, "/")
    assert '<a href="/profile">Profile</a>' in games
    assert '<a href="/" aria-current="page">Games</a>' in games
    # The gamertag goes to the profile too.
    assert '<a class="profile" href="/profile" title="Your profile">' in games
    profile = page(client, "/profile")
    assert '<a href="/profile" aria-current="page">Profile</a>' in profile
    assert '<a href="/">Games</a>' in profile
    # A game page counts as part of Games.
    assert '<a href="/" aria-current="page">Games</a>' in page(client, "/games/1")


def test_profile_and_games_share_one_overview(backend: FakeBackend, client: TestClient) -> None:
    client.get("/")
    client.get("/profile")
    assert backend.calls.count("profile") == 1


def test_hall_of_fame_forms_on_the_profile_return_there(client: TestClient) -> None:
    add(client, "1", "1b")
    assert '<input type="hidden" name="next" value="/profile">' in page(client, "/hall-of-fame")
    picker = page(client, "/hall-of-fame/picker/3")
    assert '<input type="hidden" name="next" value="/profile">' in picker
    data = {"title_id": "3", "achievement_id": "3a"}
    response = client.post("/hall-of-fame", data=data, headers=ORIGIN)
    assert response.headers["location"] == "/profile"


def test_overview_is_cached_until_refresh(backend: FakeBackend, client: TestClient) -> None:
    client.get("/")
    client.get("/games/1")
    assert backend.calls.count("profile") == 1

    response = client.post("/refresh", headers=ORIGIN)
    assert response.status_code == 303
    client.get("/")
    assert backend.calls.count("profile") == 2


def test_game_page_orders_unlocked_first(client: TestClient) -> None:
    html = client.get("/games/1").text
    assert "1</strong> / 3 achievements" in html
    assert "[gamerscore:Gamerscore]<strong>5</strong> / 35</span>" in page(client, "/games/1")
    assert html.index("Got it") < html.index("Locked one")


def test_locked_secrets_are_hidden_until_clicked(client: TestClient) -> None:
    html = client.get("/games/1").text
    secret = html[html.index("data-secret>") : html.index("</li>", html.index("data-secret>"))]
    assert "<h3>Secret achievement</h3>" in secret
    # The real details are in the page, but hidden until the Reveal toggle is used.
    assert '<div id="secret-b" hidden data-secret-content>' in secret
    assert "Spoiler!" in secret
    assert 'data-secret-toggle><span data-when="hidden">' in secret
    assert html.count("data-secret>") == 1  # unlocked and non-secret rows are untouched


def test_always_show_secrets_setting(client: TestClient) -> None:
    response = client.post("/settings", data={"always_show_secrets": "true"}, headers=ORIGIN)
    assert response.status_code == 303
    assert response.headers["location"] == "/settings?saved=1"

    html = client.get("/games/1").text
    assert "data-secret>" not in html
    assert "Secret achievement" not in html
    assert '<h3>Hidden <span class="badge badge-secret">Secret</span></h3>' in html

    # Unticked checkboxes aren't submitted at all: that means "off".
    client.post("/settings", data={}, headers=ORIGIN)
    assert "data-secret>" in client.get("/games/1").text


def test_settings_page(client: TestClient) -> None:
    html = client.get("/settings").text
    assert "Always show secret achievements" in html
    assert 'name="always_show_secrets" value="true" >' in html  # unchecked
    assert "Saved" not in html

    client.post("/settings", data={"always_show_secrets": "true"}, headers=ORIGIN)
    html = client.get("/settings?saved=1").text
    assert 'value="true" checked>' in html
    assert "[check]Saved" in page(client, "/settings?saved=1")


def test_settings_require_sign_in_and_same_origin(backend: FakeBackend, client: TestClient) -> None:
    assert client.post("/settings", data={"always_show_secrets": "true"}).status_code == 403
    assert "data-secret>" in client.get("/games/1").text
    backend.signed_in = False
    assert client.get("/settings").headers["location"] == "/login"


def test_unknown_game_is_404(client: TestClient) -> None:
    response = client.get("/games/nope")
    assert response.status_code == 404
    assert "in your history" in response.text


def test_xbox_errors_render_error_page(backend: FakeBackend, client: TestClient) -> None:
    backend.fail_with = XboxApiError("https://xbox.example", 503)
    response = client.get("/")
    assert response.status_code == 502
    assert "503" in response.text


def test_login_page_redirects_when_signed_in(client: TestClient) -> None:
    assert client.get("/login").headers["location"] == "/"


def test_device_login_flow(backend: FakeBackend, client: TestClient) -> None:
    backend.signed_in = False
    assert client.get("/login").status_code == 200

    start = client.post("/login/start", headers=ORIGIN).json()
    assert start["user_code"] == "ABCD1234"

    backend.poll_results = [DeviceLoginStatus.PENDING, DeviceLoginStatus.COMPLETE]
    assert client.post("/login/poll", headers=ORIGIN).json() == {"status": "authorization_pending"}
    assert client.post("/login/poll", headers=ORIGIN).json() == {"status": "complete"}

    # The pending code is consumed once sign-in completes.
    assert client.post("/login/poll", headers=ORIGIN).status_code == 409
    assert client.get("/").status_code == 200


def test_device_login_error(backend: FakeBackend, client: TestClient) -> None:
    client.post("/login/start", headers=ORIGIN)
    backend.poll_results = [AuthError("Sign-in failed: expired_token")]
    response = client.post("/login/poll", headers=ORIGIN)
    assert response.status_code == 400
    assert response.json() == {"status": "error", "message": "Sign-in failed: expired_token"}


def test_logout(backend: FakeBackend, client: TestClient) -> None:
    response = client.post("/logout", headers=ORIGIN)
    assert response.status_code == 303
    assert response.headers["location"] == "/login"
    assert not backend.signed_in


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"origin": "https://evil.example"},
        {"origin": "http://localhost:9999"},
        {"origin": "null"},
        # Fetch Metadata wins over a matching Origin.
        {"sec-fetch-site": "cross-site", "origin": "http://localhost"},
        {"sec-fetch-site": "same-site", "origin": "http://localhost"},
    ],
)
def test_cross_origin_posts_are_rejected(
    backend: FakeBackend, client: TestClient, headers: dict[str, str]
) -> None:
    assert client.post("/logout", headers=headers).status_code == 403
    assert backend.signed_in


def test_form_posts_from_our_own_pages_are_allowed(
    backend: FakeBackend, client: TestClient
) -> None:
    # What Chrome actually sends for a <form method="post"> under Referrer-Policy: no-referrer.
    headers = {"origin": "null", "sec-fetch-site": "same-origin"}
    assert client.post("/refresh", headers=headers).status_code == 303
    assert client.post("/logout", headers=headers).status_code == 303
    assert not backend.signed_in


def test_untrusted_host_is_rejected(backend: FakeBackend) -> None:
    rebinding = TestClient(create_app(backend), base_url="http://evil.example")
    assert rebinding.get("/").status_code == 400


def test_security_headers(client: TestClient) -> None:
    headers = client.get("/").headers
    assert "script-src 'self'" in headers["content-security-policy"]
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["referrer-policy"] == "no-referrer"


def test_static_assets_served(client: TestClient) -> None:
    assert client.get("/static/app.js").status_code == 200
    assert client.get("/static/styles.css").status_code == 200
    assert client.get("/static/favicon.svg").status_code == 200
    assert 'rel="icon" href="http://localhost/static/favicon.svg"' in client.get("/").text


def test_topbar_shows_gamerpic_next_to_gamertag(client: TestClient) -> None:
    html = client.get("/").text
    assert (
        '<img class="gamerpic" src="https://img.example/gamerpic.png" alt="" '
        'width="32" height="32">'
        '<span class="gamertag">Tester</span>'
    ) in html


def test_topbar_without_gamerpic(backend: FakeBackend, client: TestClient) -> None:
    backend.gamerpic_url = None
    html = client.get("/").text
    assert 'class="gamerpic"' not in html
    assert '<span class="gamertag">Tester</span>' in html


def test_games_page_marks_mythic_games(client: TestClient) -> None:
    html = client.get("/").text
    assert html.count('class="game-card is-mythic"') == 2
    assert html.count('class="mythic-emblem"') == 2
    assert "Mythic games" in client.get("/profile").text


def test_game_page_marks_mythic(client: TestClient) -> None:
    html = page(client, "/games/1")
    assert 'class="game-hero is-mythic"' in html
    assert "[star]Mythic" in html


def test_game_page_for_non_mythic_game(client: TestClient) -> None:
    html = client.get("/games/3").text
    assert "is-mythic" not in html
    assert "[star]Mythic" not in page(client, "/games/3")


def test_backward_compatibility_shows_on_the_game_page_not_the_tiles(client: TestClient) -> None:
    html = page(client, "/")
    # Tiles stay short: just the platform. The "Plays on" filter still knows each game's.
    assert "ackward compatible" not in html
    assert 'data-play-on="xbox360"' in html
    assert html.count('data-play-on="series"') == 2
    assert "[check]Backward compatible<" in page(client, "/games/1")
    assert "[cross]Not backward compatible<" in page(client, "/games/2")


def test_tiles_leave_mythic_to_the_art(client: TestClient) -> None:
    html = page(client, "/")
    # The emblem on Borderlands and Serious Sam.
    assert html.count('alt="Mythic"') == 2
    assert "[star]Mythic" not in html


def test_completed_games_have_no_progress_bar(client: TestClient) -> None:
    html = client.get("/").text
    # Serious Sam (12/12) shows "Completed" instead of a full bar; the others keep theirs.
    assert 'aria-label="Serious Sam HD progress"' not in html
    assert 'aria-label="Borderlands 2 progress"' in html
    assert 'aria-label="Halo 3 progress"' in html


def test_game_page_progress_bar_until_every_achievement_is_unlocked(client: TestClient) -> None:
    assert 'aria-label="Achievements unlocked"' in client.get("/games/1").text
    everything = [replace(a, is_unlocked=True) for a in ACHIEVEMENTS]
    saved = ACHIEVEMENTS[:]
    ACHIEVEMENTS[:] = everything
    try:
        html = page(client, "/games/2")
    finally:
        ACHIEVEMENTS[:] = saved
    assert 'aria-label="Achievements unlocked"' not in html
    assert "[check]Completed" in html


def test_game_filters_are_checkbox_dropdowns(client: TestClient) -> None:
    html = client.get("/").text
    for key, label in [("generation", "Platform"), ("playOn", "Plays on"), ("mythic", "Mythic")]:
        assert f'data-filter-group="{key}"' in html
        assert f'<span class="visually-hidden">{label}' in html
    assert html.count('type="checkbox"') == 7
    assert '<input type="checkbox" value="xbox360">Xbox 360</label>' in html
    assert "<select" in html  # sorting stays a single choice


def test_game_page_says_which_console_to_use(client: TestClient) -> None:
    assert "plays on Xbox Series X|S" in client.get("/games/1").text
    assert "you'll need an Xbox 360" in client.get("/games/2").text.replace("&#39;", "'")


def test_game_page_shows_description_over_screenshot(client: TestClient) -> None:
    html = client.get("/games/1").text
    assert '<p class="game-description">Shoot and loot.</p>' in html
    assert 'class="hero-backdrop " src="https://img.example/shot.jpg"' in html


def test_game_page_without_screenshot_blurs_box_art(
    backend: FakeBackend, client: TestClient
) -> None:
    backend.details = TitleDetails()
    html = client.get("/games/1").text
    assert 'class="hero-backdrop hero-backdrop-blur" src="https://img.example/box.jpg"' in html
    assert "game-description" not in html


def test_game_page_survives_details_failure(backend: FakeBackend, client: TestClient) -> None:
    backend.details_error = XboxApiError("https://titlehub.example", 500)
    response = client.get("/games/1")
    assert response.status_code == 200
    assert "Got it" in response.text


class FakeScreenshots:
    def __init__(self, marketplace: str | None = None) -> None:
        self.asked: list[str] = []
        self.marketplace = marketplace

    def marketplace_background(self, title_id: str) -> str | None:
        self.asked.append(f"marketplace:{title_id}")
        return self.marketplace

    def find(self, game: str) -> str | None:
        self.asked.append(game)
        return "https://img.example/found.jpg"


def test_game_without_store_screenshot_uses_fallback_source(backend: FakeBackend) -> None:
    screenshots = FakeScreenshots()
    client = TestClient(create_app(backend, screenshots=screenshots), base_url="http://localhost")
    backend.details = TitleDetails(description="Old game.")
    html = client.get("/games/2").text
    assert 'class="hero-backdrop " src="https://img.example/found.jpg"' in html
    # No official 360 Marketplace art, so it searched by name.
    assert screenshots.asked == ["marketplace:2", "Serious Sam HD"]


def test_360_game_prefers_official_marketplace_art(backend: FakeBackend) -> None:
    screenshots = FakeScreenshots(marketplace="http://download.example/background.jpg")
    client = TestClient(create_app(backend, screenshots=screenshots), base_url="http://localhost")
    backend.details = TitleDetails(description="Old game.")
    html = client.get("/games/2").text
    assert 'class="hero-backdrop " src="http://download.example/background.jpg"' in html
    assert screenshots.asked == ["marketplace:2"]


def test_store_screenshot_skips_fallback_source(backend: FakeBackend) -> None:
    screenshots = FakeScreenshots()
    client = TestClient(create_app(backend, screenshots=screenshots), base_url="http://localhost")
    client.get("/games/1")
    assert screenshots.asked == []


def test_gamerscore_symbol_next_to_every_gamerscore(client: TestClient) -> None:
    profile = page(client, "/profile")
    assert '<span class="gs tile-value">[gamerscore:Gamerscore]65,900</span>' in profile
    games = page(client, "/")
    assert '<span class="gs muted">[gamerscore:Gamerscore]560 / 690</span>' in games
    game = page(client, "/games/1")
    assert '<span class="gs gs-strong">[gamerscore:Gamerscore]20</span>' in game


def test_no_emoji_left_in_pages(client: TestClient) -> None:
    pictographs = re.compile("[\U0001f000-\U0001ffff\u2600-\u27bf\u2b50]")
    for path in ["/", "/games/1", "/games/2", "/settings"]:
        assert not pictographs.findall(client.get(path).text), path


def test_status_and_placeholder_icons(client: TestClient) -> None:
    game = page(client, "/games/1")
    assert '<span class="status">[lock]Locked</span>' in game
    assert '<span class="status status-unlocked">[trophy]01 Mar 2024</span>' in game
    assert "data-secret-cover>[eye-off]</div>" in game
    assert "[arrow-left]All games" in game


def test_game_page_shows_how_many_gamers_unlocked_each_achievement(client: TestClient) -> None:
    game = page(client, "/games/1")
    assert '<span class="muted">41.4% of gamers unlocked this</span>' in game
    # Rare (under 10%) gets the diamond badge; Ultra rare (under 1%) its own icon.
    assert (
        '<span class="badge badge-rarity badge-rare">[diamond]Rare</span>'
        '<span class="muted">4.1% of gamers unlocked this</span>'
    ) in game
    assert '<span class="badge badge-rarity badge-ultra-rare">[ultra-rare]Ultra rare</span>' in game
    assert "0.35% of gamers unlocked this" in game
    assert "Common" not in game  # common ones get the percentage only


def test_hidden_secret_still_shows_its_rarity(client: TestClient) -> None:
    html = client.get("/games/1").text
    secret = html[html.index("data-secret>") : html.index("</li>", html.index("data-secret>"))]
    content_end = secret.index("</div>", secret.index("data-secret-content>"))
    # Outside the hidden details, so it's visible before revealing (it isn't a spoiler).
    assert secret.index("0.35% of gamers unlocked this") > content_end


def test_achievements_can_be_sorted_by_rarity(client: TestClient) -> None:
    html = client.get("/games/1").text
    assert '<option value="rarest">Rarest first</option>' in html
    assert '<option value="common">Most common first</option>' in html
    assert 'data-order="0" data-rarity="4.12"' in html  # sorted client-side by app.js


def test_achievement_without_rarity_shows_no_line(backend: FakeBackend, client: TestClient) -> None:
    ACHIEVEMENTS.append(Achievement("d", "Unknown", "", 5, False, None, False))
    try:
        html = client.get("/games/1").text
    finally:
        ACHIEVEMENTS.pop()
    row = html[html.rindex('data-order="3"') :]
    assert "data-rarity" not in row[: row.index(">")]
    assert html.count("of gamers unlocked this") == 3


def test_profile_loads_rarest_showcase_after_the_page(
    backend: FakeBackend, client: TestClient
) -> None:
    html = client.get("/profile").text
    assert "Your rarest achievements" in html
    assert "data-showcase" in html
    # The profile page itself doesn't wait on ~90 achievement requests.
    assert not [c for c in backend.calls if c.startswith("unlocked:")]


def test_showcase_lists_rarest_unlocked_achievements_across_games(client: TestClient) -> None:
    html = page(client, "/showcase")
    names = re.findall(r"<h3>(.*?)</h3>", html)
    # Rarest first, at most two per game (Borderlands' other two are left out).
    assert names == ["Serious ultra rare", "Borderlands rarest", "Borderlands rare", "Halo rare"]
    assert "No rarity data" not in html
    assert "[ultra-rare]Ultra rare" in html
    assert "<strong>0.42%</strong>" in html
    # Each card opens its game page, scrolled to that achievement.
    assert 'href="/games/2#achievement-2a"' in html
    assert "Serious Sam HD" in html  # the game each one is from


def test_showcase_is_cached_until_a_games_progress_changes(
    backend: FakeBackend, client: TestClient
) -> None:
    client.get("/showcase")
    client.get("/showcase")
    assert backend.calls.count("unlocked:1") == 1

    TITLES[0] = replace(TITLES[0], current_achievements=57, current_gamerscore=570)
    try:
        client.post("/refresh", headers=ORIGIN)
        client.get("/showcase")
    finally:
        TITLES[0] = replace(TITLES[0], current_achievements=56, current_gamerscore=560)
    assert backend.calls.count("unlocked:1") == 2
    assert backend.calls.count("unlocked:3") == 1


def test_showcase_skips_a_game_that_fails_to_load(backend: FakeBackend, client: TestClient) -> None:
    backend.unlocked_errors = {"2"}
    response = client.get("/showcase")
    assert response.status_code == 200
    assert "Borderlands rare" in response.text
    assert "Serious ultra rare" not in response.text
    backend.unlocked_errors = set()
    assert "Serious ultra rare" in client.get("/showcase").text  # failures aren't cached


def test_showcase_requires_sign_in(backend: FakeBackend, client: TestClient) -> None:
    backend.signed_in = False
    assert client.get("/showcase").status_code == 401


@pytest.mark.parametrize(
    ("value", "expected"),
    [(41.43, "41.4%"), (10.0, "10.0%"), (1.0, "1.0%"), (0.35, "0.35%"), (0.004, "under 0.01%")],
)
def test_percent_format(value: float, expected: str) -> None:
    assert format_percent(value) == expected


# --- Hall of fame -------------------------------------------------------------

JSON = {**ORIGIN, "accept": "application/json"}


def add(client: TestClient, title_id: str, achievement_id: str, **extra: str) -> Any:
    data = {"title_id": title_id, "achievement_id": achievement_id, **extra}
    return client.post("/hall-of-fame", data=data, headers=JSON)


def test_both_profile_rows_have_arrows_to_scroll_through_them(client: TestClient) -> None:
    dashboard = page(client, "/profile")
    assert 'data-carousel-controls="showcase"' in dashboard
    assert 'aria-label="Previous rare achievements">[chevron-left]</button>' in dashboard
    assert 'aria-label="More rare achievements">[chevron-right]</button>' in dashboard
    assert 'data-carousel-controls="hall-of-fame"' in dashboard
    assert 'aria-label="More hall of fame achievements">[chevron-right]</button>' in dashboard
    assert 'data-carousel="hall-of-fame"' in dashboard


def test_empty_hall_of_fame_fills_a_row_with_placeholders(client: TestClient) -> None:
    dashboard = page(client, "/profile")
    assert "Hall of fame" in dashboard
    assert "proudest of" not in dashboard
    assert dashboard.count("data-open-picker>[plus]<span>Add an achievement</span>") == 4


def test_hall_of_fame_always_has_one_empty_slot_to_add_more(backend: FakeBackend) -> None:
    store = HallOfFameStore(path=None, slots=10)
    client = TestClient(create_app(backend, hall_of_fame=store), base_url="http://localhost")
    for id_ in ["1a", "1b", "1c", "1d", "3a"]:
        add(client, id_[0], id_)
    section = client.get("/hall-of-fame").text
    assert section.count('class="ach-card ach-card-hof"') == 5
    assert section.count("data-open-picker") == 1


def test_full_hall_of_fame_has_no_empty_slot(backend: FakeBackend) -> None:
    store = HallOfFameStore(path=None, slots=1)
    client = TestClient(create_app(backend, hall_of_fame=store), base_url="http://localhost")
    add(client, "1", "1b")
    assert "data-open-picker" not in client.get("/hall-of-fame").text


def test_add_to_hall_of_fame(client: TestClient) -> None:
    response = add(client, "1", "1b")
    assert response.status_code == 200
    assert response.json() == {
        "in_hall_of_fame": True,
        "message": "Added “Borderlands rare” to your hall of fame.",
    }
    section = page(client, "/hall-of-fame")
    assert "<h3>Borderlands rare</h3>" in section
    assert "Borderlands 2" in section  # the game it's from
    assert section.count("data-open-picker") == 3  # the first row of four, filled out
    assert 'href="/games/1#achievement-1b"' in section
    assert "[cross]Remove from hall of fame" in section
    assert "<h3>Borderlands rare</h3>" in client.get("/profile").text


def test_hall_of_fame_keeps_entries_across_app_restarts(
    backend: FakeBackend, tmp_path: Path
) -> None:
    path = tmp_path / "hall-of-fame.json"
    first = TestClient(
        create_app(backend, hall_of_fame=HallOfFameStore(path)), base_url="http://localhost"
    )
    add(first, "3", "3a")
    second = TestClient(
        create_app(backend, hall_of_fame=HallOfFameStore(path)), base_url="http://localhost"
    )
    assert "<h3>Halo rare</h3>" in second.get("/profile").text


def test_only_unlocked_achievements_can_be_added(client: TestClient) -> None:
    response = add(client, "1", "a")  # "Locked one"
    assert response.status_code == 404
    assert response.json()["message"] == "Only unlocked achievements can be added."
    assert add(client, "999", "1b").status_code == 404  # not one of your games


def test_full_hall_of_fame(backend: FakeBackend) -> None:
    client = TestClient(
        create_app(backend, hall_of_fame=HallOfFameStore(path=None, slots=1)),
        base_url="http://localhost",
    )
    add(client, "1", "1b")
    response = add(client, "1", "1a")
    assert response.status_code == 409
    assert "full" in response.json()["message"]


def test_remove_from_hall_of_fame(client: TestClient) -> None:
    add(client, "1", "1b")
    response = client.post(
        "/hall-of-fame/remove", data={"title_id": "1", "achievement_id": "1b"}, headers=JSON
    )
    assert response.json() == {
        "in_hall_of_fame": False,
        "message": "Removed from your hall of fame.",
    }
    assert "Borderlands rare" not in client.get("/hall-of-fame").text


def test_hall_of_fame_forms_work_without_javascript(client: TestClient) -> None:
    data = {"title_id": "1", "achievement_id": "1b", "next": "/games/1"}
    response = client.post("/hall-of-fame", data=data, headers=ORIGIN)
    assert response.status_code == 303
    assert response.headers["location"] == "/games/1"
    # Never redirect off-site.
    for unsafe in ["//evil.example", "https://evil.example", "/\\evil.example"]:
        response = client.post(
            "/hall-of-fame/remove", data={**data, "next": unsafe}, headers=ORIGIN
        )
        assert response.headers["location"] == "/"


def test_hall_of_fame_changes_need_sign_in_and_same_origin(
    backend: FakeBackend, client: TestClient
) -> None:
    data = {"title_id": "1", "achievement_id": "1b"}
    cross_site = {"sec-fetch-site": "cross-site"}
    assert client.post("/hall-of-fame", data=data, headers=cross_site).status_code == 403
    assert client.post("/hall-of-fame/remove", data=data, headers=cross_site).status_code == 403
    backend.signed_in = False
    assert client.post("/hall-of-fame", data=data, headers=ORIGIN).status_code == 401
    for path in ["/hall-of-fame", "/hall-of-fame/picker", "/hall-of-fame/picker/1"]:
        assert client.get(path).status_code == 401


def test_game_page_menu_adds_unlocked_achievements_only(client: TestClient) -> None:
    game = page(client, "/games/1")
    assert game.count('<details class="menu" data-menu>') == 1  # just "Got it", the unlocked one
    assert 'aria-label="More options for Got it"' in game
    assert '<span data-when="out">[medal]Add to hall of fame</span>' in game
    assert '<input type="hidden" name="next" value="/games/1">' in game
    assert "data-hall-of-fame-badge hidden>" in game


def test_game_page_marks_achievements_already_in_hall_of_fame(
    backend: FakeBackend, client: TestClient
) -> None:
    UNLOCKED["1"].append(ACHIEVEMENTS[2])  # "Got it"
    try:
        add(client, "1", "c")
    finally:
        UNLOCKED["1"].pop()
    game = page(client, "/games/1")
    assert 'action="/hall-of-fame/remove"' in game
    assert '<span data-when="in">[cross]Remove from hall of fame</span>' in game
    assert "data-hall-of-fame-badge>[medal]Hall of fame</span>" in game


def test_picker_lists_games_then_their_unlocked_achievements_rarest_first(
    client: TestClient,
) -> None:
    games = client.get("/hall-of-fame/picker").text
    assert games.count("data-picker-game=") == 3
    assert "56 unlocked" in games

    add(client, "1", "1b")
    achievements = page(client, "/hall-of-fame/picker/1")
    names = re.findall(r"<strong>(.*?)</strong>", achievements)
    assert names == [
        "Borderlands rarest",
        "Borderlands rare",
        "Borderlands third rarest",
        "Borderlands common",
    ]
    assert achievements.count("[check]Added") == 1  # "Borderlands rare" is already in
    assert achievements.count("data-hall-of-fame-form") == 3
    assert client.get("/hall-of-fame/picker/999").status_code == 404


def test_game_page_rows_can_be_linked_to(client: TestClient) -> None:
    html = client.get("/games/1").text
    for id_ in ["a", "b", "c"]:
        assert f'<li id="achievement-{id_}" class="achievement' in html


# --- Speed: artwork sizes, remembered data, preloading -----------------------


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class LaterTasks:
    """Stands in for background threads: runs the queued work when the test says so."""

    def __init__(self) -> None:
        self.queued: list[Callable[[], None]] = []

    def __call__(self, work: Callable[[], None]) -> None:
        self.queued.append(work)

    def run(self) -> None:
        while self.queued:
            self.queued.pop(0)()


STORE_ART = "http://store-images.s-microsoft.com/image/apps.1.box"


def test_box_art_is_sized_for_where_it_is_shown(backend: FakeBackend, client: TestClient) -> None:
    TITLES[0] = replace(TITLES[0], image_url=STORE_ART)
    try:
        dashboard = client.get("/").text
        game = client.get("/games/1").text
    finally:
        TITLES[0] = replace(TITLES[0], image_url="https://img.example/box.jpg")
    # A small copy for dashboard tiles, a larger one on the game page; never the original.
    assert f'src="https://store-images.s-microsoft.com/image/apps.1.box?w={TILE_ART_WIDTH}"' in (
        dashboard
    )
    assert f"apps.1.box?w={GAME_ART_WIDTH}" in game
    assert f'{STORE_ART}"' not in dashboard + game
    # Art from other hosts is left alone.
    assert 'src="https://img.example/box.jpg"' in dashboard


def test_game_page_is_remembered_until_its_progress_changes(
    backend: FakeBackend, client: TestClient
) -> None:
    client.get("/games/1")
    client.get("/games/1")
    assert backend.calls.count("achievements:1") == 1
    assert backend.calls.count("details:1") == 1

    TITLES[0] = replace(TITLES[0], current_achievements=57, current_gamerscore=570)
    try:
        client.post("/refresh", headers=ORIGIN)
        client.get("/games/1")
    finally:
        TITLES[0] = replace(TITLES[0], current_achievements=56, current_gamerscore=560)
    assert backend.calls.count("achievements:1") == 2  # a new unlock: fetched again
    assert backend.calls.count("details:1") == 1  # the store listing didn't change


def test_game_page_refetches_after_a_day(backend: FakeBackend) -> None:
    clock = FakeClock()
    client = TestClient(create_app(backend, clock=clock), base_url="http://localhost")
    client.get("/games/1")
    clock.now += 24 * 3600
    client.post("/refresh", headers=ORIGIN)
    client.get("/games/1")
    assert backend.calls.count("achievements:1") == 2
    assert backend.calls.count("details:1") == 2


def test_failed_store_details_are_retried_next_visit(
    backend: FakeBackend, client: TestClient
) -> None:
    backend.details_error = XboxApiError("https://titlehub.example", 500)
    assert client.get("/games/1").status_code == 200
    backend.details_error = None
    assert "Shoot and loot." in client.get("/games/1").text
    assert backend.calls.count("details:1") == 2


def test_visiting_a_game_also_serves_the_showcase_and_picker(
    backend: FakeBackend, client: TestClient
) -> None:
    client.get("/games/1")
    picker = client.get("/hall-of-fame/picker/1").text
    client.get("/showcase")
    assert "Got it" in picker  # the unlocked achievement from the game page's list
    assert "Locked one" not in picker
    assert "unlocked:1" not in backend.calls  # no second download for the same game
    assert "unlocked:2" in backend.calls


def overview_app(backend: FakeBackend) -> tuple[TestClient, FakeClock, LaterTasks]:
    clock, later = FakeClock(), LaterTasks()
    app = create_app(backend, clock=clock, run_in_background=later)
    return TestClient(app, base_url="http://localhost"), clock, later


def test_expired_overview_is_shown_at_once_and_refreshed_in_the_background(
    backend: FakeBackend,
) -> None:
    client, clock, later = overview_app(backend)
    client.get("/")
    clock.now += OVERVIEW_CACHE_SECONDS
    client.get("/")
    client.get("/")
    # Both pages used the kept copy without waiting; one refresh was queued, not two.
    assert backend.calls.count("profile") == 1
    assert len(later.queued) == 1

    later.run()
    assert backend.calls.count("profile") == 2
    client.get("/")
    assert backend.calls.count("profile") == 2  # fresh again
    assert not later.queued


def test_failed_background_refresh_keeps_the_kept_copy(backend: FakeBackend) -> None:
    client, clock, later = overview_app(backend)
    client.get("/")
    clock.now += OVERVIEW_CACHE_SECONDS
    client.get("/")
    backend.fail_with = XboxApiError("https://profile.example", 500)
    later.run()
    backend.fail_with = None
    assert "Tester" in client.get("/").text
    later.run()  # and it tries again on the next page view
    assert backend.calls.count("profile") == 3


def test_refresh_wins_over_a_background_refresh_still_running(backend: FakeBackend) -> None:
    client, clock, later = overview_app(backend)
    client.get("/")
    clock.now += OVERVIEW_CACHE_SECONDS
    client.get("/")  # queues a background refresh

    def sign_out() -> None:
        backend.while_fetching_profile = None
        client.post("/logout", headers=ORIGIN)

    backend.while_fetching_profile = sign_out
    later.run()  # signs out mid-way: the refresh must not bring the old data back
    backend.signed_in = True
    client.get("/")
    assert backend.calls.count("profile") == 3  # fetched afresh, not the stale refresh


def test_pages_ask_chrome_to_preload_game_pages_on_hover(client: TestClient) -> None:
    response = client.get("/")
    assert response.headers["speculation-rules"] == '"/speculation-rules.json"'
    rules = client.get("/speculation-rules.json")
    assert rules.headers["content-type"] == "application/speculationrules+json"
    assert rules.json() == {
        "prerender": [{"where": {"href_matches": "/games/*"}, "eagerness": "moderate"}]
    }
    # Only pages carry the header, not data or files.
    assert "speculation-rules" not in client.get("/static/app.js").headers


def test_pages_use_the_apps_own_fonts(client: TestClient) -> None:
    html = client.get("/").text
    for font in ("manrope-latin.woff2", "space-grotesk-latin.woff2"):
        assert f'href="http://localhost/static/fonts/{font}" as="font"' in html
        response = client.get(f"/static/fonts/{font}")
        assert response.status_code == 200
        assert response.content[:4] == b"wOF2"
    css = client.get("/static/styles.css").text
    # Manrope's "|" looks like a capital I, so it's left out and comes from Space Grotesk.
    manrope = css[css.index('font-family: "Manrope"') :]
    assert "U+0000-007B,U+007D-00FF" in manrope[: manrope.index("}")]
    assert '--font-text: "Manrope", "Space Grotesk"' in css
    for licence in ("OFL-manrope.txt", "OFL-space-grotesk.txt"):
        assert "SIL OPEN FONT LICENSE" in client.get(f"/static/fonts/{licence}").text


# --- Progress over time -------------------------------------------------------


def dated(id_: str, at: datetime | None, gamerscore: int = 10) -> Achievement:
    return Achievement(id_, id_, "", gamerscore, True, at, False)


@pytest.fixture
def history(monkeypatch: pytest.MonkeyPatch) -> None:
    """Borderlands: an undated unlock between two dated ones; Halo: one with no date at all."""
    monkeypatch.setitem(
        UNLOCKED,
        "1",
        [
            dated("1a", datetime(2012, 3, 23, tzinfo=UTC), 20),
            dated("1b", None, 10),
            dated("1c", datetime(2012, 3, 21, tzinfo=UTC), 5),
        ],
    )
    monkeypatch.setitem(UNLOCKED, "2", [dated("2a", datetime(2026, 1, 5, tzinfo=UTC), 15)])
    monkeypatch.setitem(UNLOCKED, "3", [dated("3a", None, 50)])


def test_profile_loads_progress_after_the_page(backend: FakeBackend, client: TestClient) -> None:
    html = client.get("/profile").text
    assert "Your progress over time" in html
    assert html.index("Hall of fame") < html.index("Your progress over time")
    assert "data-progress" in html
    assert not [c for c in backend.calls if c.startswith("unlocked:")]


@pytest.mark.usefixtures("history")
def test_progress_timeline(client: TestClient) -> None:
    html = page(client, "/profile/timeline")
    assert "data-timeline" in html
    # One chart, and a choice of what it shows.
    assert html.count('class="chart"') == 1
    for measure, label, total in [
        ("gamerscore", "Gamerscore", "100"),
        ("achievements", "Achievements", "5"),
        ("games", "Games played", "3"),
        ("completions", "Games completed", "1"),  # Serious Sam
        ("mythics", "Mythic games", "2"),  # Borderlands and Serious Sam
    ]:
        pressed = "true" if measure == "gamerscore" else "false"
        assert (
            f'data-measure="{measure}" data-label="{label}" data-total="{total}" '
            f'aria-pressed="{pressed}">{label}</button>'
        ) in html
    assert '<span data-chart-label>Gamerscore</span> <span class="chart-total">' in html
    assert "<span data-chart-total>100</span> now" in html
    assert "could have become Mythic at any point from its first unlock to its last" in html
    assert "you've played ha" not in html  # all three have unlocks
    assert "2 unlocks (60 G) have no date from Xbox" in html
    assert '<a href="/settings">Tell us when you got your first Xbox</a>' in html
    # Without a first Xbox date, the earliest dated unlock (21 Mar 2012) is the floor:
    # Halo's undated 50 G could be any time from then until it was last played.
    # Columns: gamerscore, achievements, games, completions, Mythic games.
    assert (
        '<tr><th scope="row">2012</th><td>35\u201385</td><td>3\u20134</td>'
        "<td>1\u20132</td><td>0</td><td>1</td></tr>"
    ) in html
    assert (
        '<tr><th scope="row">2026</th><td>100</td><td>5</td><td>3</td><td>1</td><td>2</td></tr>'
    ) in html


@pytest.mark.usefixtures("history")
def test_progress_timeline_explains_games_without_unlocks(
    monkeypatch: pytest.MonkeyPatch, client: TestClient
) -> None:
    monkeypatch.setitem(UNLOCKED, "3", [])
    html = page(client, "/profile/timeline")
    assert 'data-measure="games" data-label="Games played" data-total="2"' in html
    assert "1 game you've played has no unlocks to date it by, so isn't counted." in html


@pytest.mark.usefixtures("history")
def test_progress_timeline_points_are_one_per_day(client: TestClient) -> None:
    html = client.get("/profile/timeline").text
    points = json.loads(html.split("data-points='")[1].split("'")[0])
    assert set(points) == {"gamerscore", "achievements", "games", "completions", "mythics"}
    start = int(datetime(2012, 3, 21, tzinfo=UTC).timestamp() // 86400)  # first possible unlock
    assert f'data-start="{start}"' in html
    gamerscore = points["gamerscore"]
    days = [p[0] for p in gamerscore]
    assert days == sorted(set(days))
    assert gamerscore[0] == [int(datetime(2012, 3, 21, tzinfo=UTC).timestamp() // 86400), 65, 5]
    assert gamerscore[-1][1:] == [100, 100]
    assert points["achievements"][-1][1:] == [5, 5]


@pytest.mark.usefixtures("history")
def test_progress_timeline_uses_first_xbox_setting(client: TestClient) -> None:
    client.post("/settings", data={"first_xbox": "2007-10"}, headers=ORIGIN)
    html = page(client, "/profile/timeline")
    assert "no earlier than your first Xbox (October 2007)." in html
    assert "Tell us when" not in html
    assert '<tr><th scope="row">2007</th><td>0\u201350</td><td>0\u20131</td>' in html


@pytest.mark.usefixtures("history")
def test_progress_uses_unlock_order_even_after_visiting_a_game(
    backend: FakeBackend, client: TestClient
) -> None:
    # A game page keeps the full list, which for 360 games is in the game's own order.
    client.get("/games/1")
    client.get("/profile/timeline")
    assert "unlocked:1" in backend.calls
    client.get("/profile/timeline")
    assert backend.calls.count("unlocked:1") == 1  # and then it's kept


@pytest.mark.usefixtures("history")
def test_progress_timeline_says_when_games_fail(backend: FakeBackend, client: TestClient) -> None:
    backend.unlocked_errors = {"3"}
    html = page(client, "/profile/timeline")
    assert "Couldn't load 1 game from Xbox, so these totals are short." in html
    assert "1 unlock (10 G) has no date from Xbox" in html  # just Borderlands' now


def test_progress_timeline_needs_sign_in(backend: FakeBackend, client: TestClient) -> None:
    backend.signed_in = False
    assert client.get("/profile/timeline").status_code == 401


def test_first_xbox_setting(client: TestClient) -> None:
    html = client.get("/settings").text
    assert "When did you get your first Xbox?" in html
    assert 'name="first_xbox" value=""' in html
    client.post("/settings", data={"first_xbox": "2007-10"}, headers=ORIGIN)
    assert 'name="first_xbox" value="2007-10"' in client.get("/settings").text
    client.post("/settings", data={"first_xbox": "not a month"}, headers=ORIGIN)
    assert 'name="first_xbox" value=""' in client.get("/settings").text
