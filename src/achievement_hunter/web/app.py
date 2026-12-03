"""Local, single-user web UI.

Bound to localhost by `achievement-hunter serve`. Tokens stay server-side (in the OS
keychain); the browser only ever sees rendered achievement data.
"""

import logging
import threading
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit

import httpx
from fastapi import Depends, FastAPI, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.trustedhost import TrustedHostMiddleware

from achievement_hunter.artwork import ScreenshotFinder
from achievement_hunter.errors import AchievementHunterError, AuthError, NotSignedInError
from achievement_hunter.hall_of_fame import HallOfFameFullError, HallOfFameStore
from achievement_hunter.microsoft_auth import DeviceCode, DeviceLoginStatus
from achievement_hunter.models import (
    Achievement,
    Generation,
    PlayOn,
    Profile,
    Rarity,
    TitleDetails,
    TitleProgress,
    format_percent,
    sort_for_display,
)
from achievement_hunter.session import XboxSession, make_http_client
from achievement_hunter.settings import Settings, SettingsStore
from achievement_hunter.token_store import KeyringTokenStore

HERE = Path(__file__).parent
OVERVIEW_CACHE_SECONDS = 300
# Rarity percentages drift slowly; a game's unlocks only change when its progress does.
SHOWCASE_CACHE_SECONDS = 24 * 3600
SHOWCASE_SIZE = 24  # one scrollable row on the dashboard
SHOWCASE_PER_GAME = 2  # so one huge game (e.g. Minecraft) can't fill the whole showcase
SHOWCASE_WORKERS = 6  # all ~90 games load in a few seconds without hitting Xbox's rate limit
# Rejecting other Host headers blocks DNS-rebinding attacks against this local server.
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; img-src 'self' https: http:; script-src 'self'; "
        "style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}


logger = logging.getLogger(__name__)


class ScreenshotSource(Protocol):
    def marketplace_background(self, title_id: str) -> str | None: ...
    def find(self, game: str) -> str | None: ...


def _details_or_empty(
    xbox: "XboxReader", title: TitleProgress, screenshots: ScreenshotSource | None
) -> TitleDetails:
    """Description and screenshot are nice-to-haves: never fail the page over them."""
    try:
        details = xbox.title_details(title.title_id)
    except (AchievementHunterError, httpx.HTTPError):
        logger.warning("Couldn't load store details for title %s", title.title_id, exc_info=True)
        details = TitleDetails()
    if details.screenshot_url is None and screenshots is not None:
        # Delisted Xbox 360 games have no store screenshots: prefer the official 360
        # Marketplace art (matched by title ID), then search elsewhere by name.
        try:
            found = None
            if title.generation is Generation.XBOX_360:
                found = screenshots.marketplace_background(title.title_id)
            details = replace(details, screenshot_url=found or screenshots.find(title.name))
        except httpx.HTTPError:
            logger.warning("Couldn't find a screenshot for %r", title.name, exc_info=True)
    return details


class XboxReader(Protocol):
    def profile(self) -> Profile: ...
    def title_history(self) -> list[TitleProgress]: ...
    def achievements(self, title: TitleProgress) -> list[Achievement]: ...
    def unlocked_achievements(self, title: TitleProgress) -> list[Achievement]: ...
    def title_details(self, title_id: str) -> TitleDetails: ...


class Backend(Protocol):
    def is_signed_in(self) -> bool: ...
    def client(self) -> XboxReader: ...
    def start_device_login(self) -> DeviceCode: ...
    def poll_device_login(self, code: DeviceCode) -> DeviceLoginStatus: ...
    def sign_out(self) -> None: ...


@dataclass(frozen=True, slots=True)
class DashboardStats:
    gamerscore: int
    games_played: int
    games_completed: int
    mythics: int
    achievements_unlocked: int

    @classmethod
    def from_overview(cls, profile: Profile, titles: list[TitleProgress]) -> "DashboardStats":
        return cls(
            gamerscore=profile.gamerscore,
            games_played=len(titles),
            games_completed=sum(t.is_completed for t in titles),
            mythics=sum(t.is_mythic for t in titles),
            achievements_unlocked=sum(t.current_achievements for t in titles),
        )


@dataclass(frozen=True, slots=True)
class ShowcaseEntry:
    title: TitleProgress
    achievement: Achievement


class RarestShowcase:
    """The user's rarest unlocked achievements across every game, at most two per game.

    Also the source of unlocked achievements for the hall of fame picker.

    Needs one Xbox request per game, so each game's unlocks are cached until its progress
    changes (or for a day, as rarity drifts). Games that fail to load are skipped and
    retried next time rather than failing the whole showcase.
    """

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._unlocked: dict[str, tuple[float, tuple[int, int], list[Achievement]]] = {}

    def rarest(
        self, xbox: XboxReader, titles: list[TitleProgress], limit: int = SHOWCASE_SIZE
    ) -> list[ShowcaseEntry]:
        played = [t for t in titles if t.current_achievements or t.current_gamerscore]
        with ThreadPoolExecutor(max_workers=SHOWCASE_WORKERS) as pool:
            unlocked = list(pool.map(lambda t: self.unlocked_in(xbox, t), played))
        entries = [
            ShowcaseEntry(title, a)
            for title, achievements in zip(played, unlocked, strict=True)
            for a in achievements
            if a.is_unlocked and a.unlocked_by_percent is not None
        ]
        entries.sort(key=lambda e: (e.achievement.unlocked_by_percent, e.title.name))
        shown: list[ShowcaseEntry] = []
        per_game: dict[str, int] = {}
        for entry in entries:
            count = per_game.get(entry.title.title_id, 0)
            if count < SHOWCASE_PER_GAME:
                per_game[entry.title.title_id] = count + 1
                shown.append(entry)
        return shown[:limit]

    def unlocked_in(self, xbox: XboxReader, title: TitleProgress) -> list[Achievement]:
        progress = (title.current_achievements, title.current_gamerscore)
        with self._lock:
            cached = self._unlocked.get(title.title_id)
        if cached and cached[1] == progress and self._clock() - cached[0] < SHOWCASE_CACHE_SECONDS:
            return cached[2]
        try:
            achievements = xbox.unlocked_achievements(title)
        except (AchievementHunterError, httpx.HTTPError):
            logger.warning("Couldn't load unlocks for title %s", title.title_id, exc_info=True)
            return []
        with self._lock:
            self._unlocked[title.title_id] = (self._clock(), progress, achievements)
        return achievements

    def clear(self) -> None:
        with self._lock:
            self._unlocked.clear()


class _AppState:
    """Per-process state: the in-flight sign-in and a short-lived overview cache."""

    def __init__(self, backend: Backend, clock: Callable[[], float] = time.monotonic) -> None:
        self.backend = backend
        self.pending_login: DeviceCode | None = None
        self._clock = clock
        self._lock = threading.Lock()
        self._overview: tuple[float, Profile, list[TitleProgress]] | None = None

    def overview(self) -> tuple[Profile, list[TitleProgress]]:
        with self._lock:
            cached = self._overview
        if cached and self._clock() - cached[0] < OVERVIEW_CACHE_SECONDS:
            return cached[1], cached[2]
        client = self.backend.client()
        profile, titles = client.profile(), client.title_history()
        with self._lock:
            self._overview = (self._clock(), profile, titles)
        return profile, titles

    def clear_cache(self) -> None:
        with self._lock:
            self._overview = None


def require_same_origin(request: Request) -> None:
    """Reject state-changing requests from other sites (CSRF).

    Browsers set Sec-Fetch-Site themselves and pages can't forge it. Prefer it over
    Origin: with our no-referrer policy, form posts send `Origin: null` even from our
    own pages. Origin remains the fallback for browsers without Fetch Metadata.
    """
    site = request.headers.get("sec-fetch-site")
    if site is not None:
        allowed = site == "same-origin"
    else:
        origin = request.headers.get("origin")
        allowed = origin is not None and urlsplit(origin).netloc == request.headers.get("host")
    if not allowed:
        raise HTTPException(status_code=403, detail="Cross-origin request blocked.")


def _local_path(path: str, default: str = "/") -> str:
    """Only redirect back to our own pages (never "//evil.example" or "https://...")."""
    return path if path.startswith("/") and not path.startswith(("//", "/\\")) else default


def _wants_json(request: Request) -> bool:
    return "application/json" in request.headers.get("accept", "")


def _format_date(value: datetime | None) -> str:
    return value.strftime("%d %b %Y") if value else ""


def create_app(
    backend: Backend,
    on_shutdown: Callable[[], None] | None = None,
    screenshots: ScreenshotSource | None = None,
    settings: SettingsStore | None = None,
    hall_of_fame: HallOfFameStore | None = None,
) -> FastAPI:
    settings = settings or SettingsStore(path=None)
    hall_of_fame = hall_of_fame or HallOfFameStore(path=None)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        if on_shutdown:
            on_shutdown()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    state = _AppState(backend)
    showcase = RarestShowcase()
    templates = Jinja2Templates(directory=HERE / "templates")
    templates.env.filters["date"] = _format_date
    templates.env.filters["number"] = lambda n: f"{n:,}"
    templates.env.filters["percent"] = format_percent
    templates.env.globals["Rarity"] = Rarity
    templates.env.globals["XBOX_360"] = Generation.XBOX_360
    templates.env.globals["PlayOn"] = PlayOn

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
    app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")

    @app.middleware("http")
    async def security_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        return response

    def error_page(request: Request, message: str, status_code: int) -> Response:
        return templates.TemplateResponse(
            request, "error.html", {"message": message}, status_code=status_code
        )

    @app.exception_handler(NotSignedInError)
    async def not_signed_in(request: Request, _: Exception) -> Response:
        return RedirectResponse("/login", status_code=303)

    @app.exception_handler(AchievementHunterError)
    async def app_error(request: Request, error: Exception) -> Response:
        return error_page(request, str(error), 502)

    @app.exception_handler(httpx.HTTPError)
    async def network_error(request: Request, _: Exception) -> Response:
        return error_page(request, "Couldn't reach Xbox Live. Check your connection.", 502)

    @app.get("/", response_class=HTMLResponse)
    def dashboard(request: Request) -> Response:
        if not backend.is_signed_in():
            return RedirectResponse("/login", status_code=303)
        profile, titles = state.overview()
        return templates.TemplateResponse(
            request,
            "dashboard.html",
            {
                "profile": profile,
                "titles": titles,
                "stats": DashboardStats.from_overview(profile, titles),
                "hall_of_fame": hall_of_fame.entries(),
                "hall_of_fame_slots": hall_of_fame.slots,
            },
        )

    @app.get("/showcase", response_class=HTMLResponse)
    def rarest_showcase(request: Request) -> Response:
        """The dashboard's "rarest achievements" section, fetched after the page loads."""
        if not backend.is_signed_in():
            return Response(status_code=401)
        _, titles = state.overview()
        return templates.TemplateResponse(
            request,
            "showcase.html",
            {"entries": showcase.rarest(backend.client(), titles)},
        )

    @app.get("/games/{title_id}", response_class=HTMLResponse)
    def game(request: Request, title_id: str) -> Response:
        if not backend.is_signed_in():
            return RedirectResponse("/login", status_code=303)
        profile, titles = state.overview()
        title = next((t for t in titles if t.title_id == title_id), None)
        if title is None:
            return error_page(request, "That game isn't in your history.", 404)
        xbox = backend.client()
        # Fetch store details alongside achievements; both are separate Xbox requests.
        with ThreadPoolExecutor(max_workers=1) as pool:
            details = pool.submit(_details_or_empty, xbox, title, screenshots)
            achievements = sort_for_display(xbox.achievements(title))
            details_result = details.result()
        unlocked = [a for a in achievements if a.is_unlocked]
        return templates.TemplateResponse(
            request,
            "game.html",
            {
                "profile": profile,
                "title": title,
                "details": details_result,
                "achievements": achievements,
                "unlocked_count": len(unlocked),
                "earned_gamerscore": sum(a.gamerscore for a in unlocked),
                "total_gamerscore": sum(a.gamerscore for a in achievements),
                "show_secrets": settings.load().always_show_secrets,
                "hall_of_fame_keys": hall_of_fame.keys(),
            },
        )

    # --- Hall of fame ---------------------------------------------------------

    def require_signed_in() -> None:
        if not backend.is_signed_in():
            raise HTTPException(status_code=401, detail="Not signed in.")

    @app.get(
        "/hall-of-fame", response_class=HTMLResponse, dependencies=[Depends(require_signed_in)]
    )
    def hall_of_fame_section(request: Request) -> Response:
        """The dashboard's hall of fame, re-fetched by app.js after adding or removing."""
        return templates.TemplateResponse(
            request,
            "hall_of_fame.html",
            {"hall_of_fame": hall_of_fame.entries(), "hall_of_fame_slots": hall_of_fame.slots},
        )

    @app.get(
        "/hall-of-fame/picker",
        response_class=HTMLResponse,
        dependencies=[Depends(require_signed_in)],
    )
    def picker_games(request: Request) -> Response:
        _, titles = state.overview()
        played = [t for t in titles if t.current_achievements or t.current_gamerscore]
        return templates.TemplateResponse(request, "picker_games.html", {"titles": played})

    @app.get(
        "/hall-of-fame/picker/{title_id}",
        response_class=HTMLResponse,
        dependencies=[Depends(require_signed_in)],
    )
    def picker_achievements(request: Request, title_id: str) -> Response:
        title = find_title(title_id)
        achievements = sorted(
            showcase.unlocked_in(backend.client(), title),
            key=lambda a: (a.unlocked_by_percent is None, a.unlocked_by_percent or 0),
        )
        return templates.TemplateResponse(
            request,
            "picker_achievements.html",
            {
                "title": title,
                "achievements": achievements,
                "hall_of_fame_keys": hall_of_fame.keys(),
            },
        )

    def find_title(title_id: str) -> TitleProgress:
        _, titles = state.overview()
        title = next((t for t in titles if t.title_id == title_id), None)
        if title is None:
            raise HTTPException(status_code=404, detail="That game isn't in your history.")
        return title

    def hall_of_fame_result(
        request: Request, next_page: str, in_hall: bool, message: str, status: int = 200
    ) -> Response:
        if _wants_json(request):
            return JSONResponse(
                {"in_hall_of_fame": in_hall, "message": message}, status_code=status
            )
        if status >= 400:
            return error_page(request, message, status)
        return RedirectResponse(_local_path(next_page), status_code=303)

    @app.post(
        "/hall-of-fame",
        dependencies=[Depends(require_same_origin), Depends(require_signed_in)],
    )
    def add_to_hall_of_fame(
        request: Request,
        title_id: str = Form(),
        achievement_id: str = Form(),
        next_page: str = Form("/", alias="next"),
    ) -> Response:
        title = find_title(title_id)
        achievement = next(
            (a for a in showcase.unlocked_in(backend.client(), title) if a.id == achievement_id),
            None,
        )
        if achievement is None:
            return hall_of_fame_result(
                request, next_page, False, "Only unlocked achievements can be added.", 404
            )
        try:
            hall_of_fame.add(title, achievement)
        except HallOfFameFullError as error:
            return hall_of_fame_result(request, next_page, False, str(error), 409)
        return hall_of_fame_result(
            request, next_page, True, f"Added “{achievement.name}” to your hall of fame."
        )

    @app.post(
        "/hall-of-fame/remove",
        dependencies=[Depends(require_same_origin), Depends(require_signed_in)],
    )
    def remove_from_hall_of_fame(
        request: Request,
        title_id: str = Form(),
        achievement_id: str = Form(),
        next_page: str = Form("/", alias="next"),
    ) -> Response:
        hall_of_fame.remove(title_id, achievement_id)
        return hall_of_fame_result(request, next_page, False, "Removed from your hall of fame.")

    @app.get("/settings", response_class=HTMLResponse)
    def settings_page(request: Request, saved: bool = False) -> Response:
        if not backend.is_signed_in():
            return RedirectResponse("/login", status_code=303)
        profile, _ = state.overview()
        return templates.TemplateResponse(
            request,
            "settings.html",
            {"profile": profile, "settings": settings.load(), "saved": saved},
        )

    @app.post("/settings", dependencies=[Depends(require_same_origin)])
    def save_settings(always_show_secrets: bool = Form(False)) -> Response:
        # An unticked checkbox isn't submitted at all, hence the False default.
        settings.save(Settings(always_show_secrets=always_show_secrets))
        return RedirectResponse("/settings?saved=1", status_code=303)

    @app.get("/login", response_class=HTMLResponse)
    def login_page(request: Request) -> Response:
        if backend.is_signed_in():
            return RedirectResponse("/", status_code=303)
        return templates.TemplateResponse(request, "login.html")

    @app.post("/login/start", dependencies=[Depends(require_same_origin)])
    def login_start() -> JSONResponse:
        try:
            code = backend.start_device_login()
        except AuthError as error:
            return JSONResponse({"message": str(error)}, status_code=502)
        state.pending_login = code
        return JSONResponse(
            {
                "user_code": code.user_code,
                "verification_uri": code.verification_uri,
                "interval": code.interval,
            }
        )

    @app.post("/login/poll", dependencies=[Depends(require_same_origin)])
    def login_poll() -> JSONResponse:
        code = state.pending_login
        if code is None:
            return JSONResponse(
                {"status": "error", "message": "No sign-in in progress."}, status_code=409
            )
        try:
            status = backend.poll_device_login(code)
        except AuthError as error:
            state.pending_login = None
            return JSONResponse({"status": "error", "message": str(error)}, status_code=400)
        if status is DeviceLoginStatus.COMPLETE:
            state.pending_login = None
            state.clear_cache()
            showcase.clear()
        return JSONResponse({"status": status.value})

    @app.post("/refresh", dependencies=[Depends(require_same_origin)])
    def refresh() -> Response:
        state.clear_cache()
        return RedirectResponse("/", status_code=303)

    @app.post("/logout", dependencies=[Depends(require_same_origin)])
    def logout() -> Response:
        backend.sign_out()
        state.clear_cache()
        showcase.clear()
        return RedirectResponse("/login", status_code=303)

    return app


def create_default_app() -> FastAPI:
    """Factory used by `achievement-hunter serve` (uvicorn --factory)."""
    http = make_http_client()
    # A separate client for third-party artwork lookups, so nothing Xbox-related (like the
    # Authorization header) could ever be sent to Steam or Wikipedia.
    artwork_http = make_http_client()
    artwork_http.follow_redirects = True

    def close() -> None:
        http.close()
        artwork_http.close()

    return create_app(
        XboxSession(http, KeyringTokenStore()),
        on_shutdown=close,
        screenshots=ScreenshotFinder(artwork_http),
        settings=SettingsStore(),
        hall_of_fame=HallOfFameStore(),
    )
