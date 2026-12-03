import re
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from achievement_hunter.errors import AuthError, XboxApiError
from achievement_hunter.microsoft_auth import DeviceCode, DeviceLoginStatus
from achievement_hunter.models import (
    Achievement,
    Generation,
    Profile,
    TitleDetails,
    TitleProgress,
)
from achievement_hunter.web.app import create_app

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
    Achievement("a", "Locked one", "Do the thing", 20, False, None, False),
    Achievement("b", "Hidden", "Spoiler!", 10, False, None, True),
    Achievement("c", "Got it", "Did it", 5, True, datetime(2024, 3, 1, tzinfo=UTC), False),
]


class FakeClient:
    def __init__(self, backend: "FakeBackend") -> None:
        self.backend = backend

    def profile(self) -> Profile:
        self.backend.calls.append("profile")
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
        return ACHIEVEMENTS

    def title_details(self, title_id: str) -> TitleDetails:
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
    for path in ["/", "/games/1"]:
        response = client.get(path)
        assert response.status_code == 303
        assert response.headers["location"] == "/login"


def test_dashboard(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    html = response.text
    assert "Tester" in html
    assert "65,900" in html
    assert "Borderlands 2" in html
    assert "[check]Completed" in page(client, "/")  # Serious Sam is 100%
    assert 'href="/games/1"' in html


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


def test_dashboard_marks_mythic_games(client: TestClient) -> None:
    html = client.get("/").text
    assert html.count('class="game-card is-mythic"') == 2
    assert html.count('class="mythic-emblem"') == 2
    assert "Mythic games" in html


def test_game_page_marks_mythic(client: TestClient) -> None:
    html = page(client, "/games/1")
    assert 'class="game-hero is-mythic"' in html
    assert "[star]Mythic" in html


def test_game_page_for_non_mythic_game(client: TestClient) -> None:
    html = client.get("/games/3").text
    assert "is-mythic" not in html
    assert "[star]Mythic" not in page(client, "/games/3")


def test_dashboard_marks_backward_compatibility(client: TestClient) -> None:
    html = page(client, "/")
    assert html.count("[check]Backward compatible<") == 2
    assert html.count("[cross]Not backward compatible<") == 1
    assert 'data-play-on="xbox360"' in html
    assert html.count('data-play-on="series"') == 2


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
    dashboard = page(client, "/")
    assert '<span class="gs tile-value">[gamerscore:Gamerscore]65,900</span>' in dashboard
    assert '<span class="gs muted">[gamerscore:Gamerscore]560 / 690</span>' in dashboard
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
