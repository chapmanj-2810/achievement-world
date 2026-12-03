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
from datetime import UTC, datetime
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
from achievement_hunter.timeline import (
    Measure,
    Timeline,
    build_timeline,
    month_input,
    parse_month,
    unlock_windows,
)
from achievement_hunter.token_store import KeyringTokenStore
from achievement_hunter.xbox_client import store_image

HERE = Path(__file__).parent
OVERVIEW_CACHE_SECONDS = 300
# A game's achievements only change when its progress does; rarity percentages drift
# slowly, so even unchanged games are re-fetched daily.
ACHIEVEMENTS_CACHE_SECONDS = 24 * 3600
STORE_DETAILS_CACHE_SECONDS = 24 * 3600
SHOWCASE_SIZE = 24  # one scrollable row on the profile page
SHOWCASE_PER_GAME = 2  # so one huge game (e.g. Minecraft) can't fill the whole showcase
SHOWCASE_WORKERS = 6  # all ~90 games load in a few seconds without hitting Xbox's rate limit
# Box art widths in pixels. Unsized store art is the full original (up to several MB each);
# these are about twice the displayed size, so they stay sharp on high-resolution screens.
TILE_ART_WIDTH = 480  # game grid tiles and the hall of fame picker
GAME_ART_WIDTH = 800  # the game page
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


# Chrome starts loading a game page when the pointer rests on a link to it (about 0.2s
# before the click lands), so it's usually ready by the time it's opened. Browsers that
# don't support speculation rules ignore them. Only plain page loads are listed: never
# anything that changes data.
SPECULATION_RULES_PATH = "/speculation-rules.json"
SPECULATION_RULES = {
    "prerender": [{"where": {"href_matches": "/games/*"}, "eagerness": "moderate"}],
}

logger = logging.getLogger(__name__)


class ScreenshotSource(Protocol):
    def marketplace_background(self, title_id: str) -> str | None: ...
    def find(self, game: str) -> str | None: ...


def _details_or_empty(
    xbox: "XboxReader", title: TitleProgress, screenshots: ScreenshotSource | None
) -> tuple[TitleDetails, bool]:
    """Description and screenshot are nice-to-haves: never fail the page over them.

    Returns the details and whether they loaded fully (only then are they worth keeping).
    """
    complete = True
    try:
        details = xbox.title_details(title.title_id)
    except (AchievementHunterError, httpx.HTTPError):
        logger.warning("Couldn't load store details for title %s", title.title_id, exc_info=True)
        details, complete = TitleDetails(), False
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
            complete = False
    return details, complete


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
class ProfileStats:
    gamerscore: int
    games_played: int
    games_completed: int
    mythics: int
    achievements_unlocked: int

    @classmethod
    def from_overview(cls, profile: Profile, titles: list[TitleProgress]) -> "ProfileStats":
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


@dataclass(frozen=True, slots=True)
class _Kept[T]:
    """Something kept in memory: when it was fetched, and the game progress it reflects."""

    at: float
    value: T
    progress: tuple[int, int] = (0, 0)


def _progress(title: TitleProgress) -> tuple[int, int]:
    return (title.current_achievements, title.current_gamerscore)


class GameAchievements:
    """Each game's achievements, kept until its progress changes (or for a day).

    One store serves the game page (every achievement) and the rarest showcase and hall
    of fame picker (unlocked ones only), so a game is downloaded once, not once per
    feature. Progress comes from the title history, so a new unlock (seen after the
    overview refreshes) fetches that game again.
    """

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._all: dict[str, _Kept[list[Achievement]]] = {}
        self._unlocked: dict[str, _Kept[list[Achievement]]] = {}

    def all_in(self, xbox: "XboxReader", title: TitleProgress) -> list[Achievement]:
        """Every achievement in a game. Errors propagate: the game page can't do without."""
        achievements = self._get(self._all, title)
        if achievements is None:
            achievements = xbox.achievements(title)
            self._put(self._all, title, achievements)
        return achievements

    def unlocked_in(self, xbox: "XboxReader", title: TitleProgress) -> list[Achievement]:
        """The achievements unlocked in a game, or none if Xbox fails (retried next time)."""
        everything = self._get(self._all, title)
        if everything is not None:
            return [a for a in everything if a.is_unlocked]
        unlocked = self._get(self._unlocked, title)
        if unlocked is None:
            try:
                unlocked = xbox.unlocked_achievements(title)
            except (AchievementHunterError, httpx.HTTPError):
                logger.warning("Couldn't load unlocks for title %s", title.title_id, exc_info=True)
                return []
            self._put(self._unlocked, title, unlocked)
        return unlocked

    def in_unlock_order(self, xbox: "XboxReader", title: TitleProgress) -> list[Achievement] | None:
        """The unlocked achievements, newest first as Xbox lists them, or None if Xbox fails.

        Unlike `unlocked_in`, never filtered from the full list: for Xbox 360 games that's
        in the game's own order, and the progress timeline needs the unlock order.
        """
        unlocked = self._get(self._unlocked, title)
        if unlocked is None:
            try:
                unlocked = xbox.unlocked_achievements(title)
            except (AchievementHunterError, httpx.HTTPError):
                logger.warning("Couldn't load unlocks for title %s", title.title_id, exc_info=True)
                return None
            self._put(self._unlocked, title, unlocked)
        return unlocked

    def clear(self) -> None:
        with self._lock:
            self._all.clear()
            self._unlocked.clear()

    def _get(
        self, store: dict[str, _Kept[list[Achievement]]], title: TitleProgress
    ) -> list[Achievement] | None:
        with self._lock:
            kept = store.get(title.title_id)
        if (
            kept is None
            or kept.progress != _progress(title)
            or self._clock() - kept.at >= ACHIEVEMENTS_CACHE_SECONDS
        ):
            return None
        return kept.value

    def _put(
        self,
        store: dict[str, _Kept[list[Achievement]]],
        title: TitleProgress,
        achievements: list[Achievement],
    ) -> None:
        with self._lock:
            store[title.title_id] = _Kept(self._clock(), achievements, _progress(title))


class StoreDetails:
    """Each game's store description and screenshot. These rarely change, so keep a day."""

    def __init__(
        self, screenshots: ScreenshotSource | None, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._screenshots = screenshots
        self._clock = clock
        self._lock = threading.Lock()
        self._details: dict[str, _Kept[TitleDetails]] = {}

    def get(self, xbox: "XboxReader", title: TitleProgress) -> TitleDetails:
        with self._lock:
            kept = self._details.get(title.title_id)
        if kept and self._clock() - kept.at < STORE_DETAILS_CACHE_SECONDS:
            return kept.value
        details, complete = _details_or_empty(xbox, title, self._screenshots)
        if complete:  # a failed lookup is retried on the next visit
            with self._lock:
                self._details[title.title_id] = _Kept(self._clock(), details)
        return details


class RarestShowcase:
    """The user's rarest unlocked achievements across every game, at most two per game.

    Needs each game's unlocks, so the first load makes one Xbox request per game (in
    parallel); after that they come from `GameAchievements`. Games that fail to load
    are skipped rather than failing the whole showcase.
    """

    def __init__(self, achievements: GameAchievements) -> None:
        self._achievements = achievements

    def rarest(
        self, xbox: "XboxReader", titles: list[TitleProgress], limit: int = SHOWCASE_SIZE
    ) -> list[ShowcaseEntry]:
        played = [t for t in titles if t.current_achievements or t.current_gamerscore]
        with ThreadPoolExecutor(max_workers=SHOWCASE_WORKERS) as pool:
            unlocked = list(pool.map(lambda t: self._achievements.unlocked_in(xbox, t), played))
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


@dataclass(frozen=True, slots=True)
class ProgressTimeline:
    timeline: Timeline
    failed_games: int  # games Xbox couldn't load, so the totals miss their unlocks
    games_with_unlocks: int


class ProgressHistory:
    """Gamerscore and achievements over time, from every game's unlocks (see `timeline`)."""

    def __init__(self, achievements: GameAchievements) -> None:
        self._achievements = achievements

    def build(
        self,
        xbox: "XboxReader",
        titles: list[TitleProgress],
        first_xbox: datetime | None,
        now: datetime,
    ) -> ProgressTimeline:
        played = [t for t in titles if t.current_achievements or t.current_gamerscore]
        with ThreadPoolExecutor(max_workers=SHOWCASE_WORKERS) as pool:
            lists = list(pool.map(lambda t: self._achievements.in_unlock_order(xbox, t), played))
        games = [(t, a) for t, a in zip(played, lists, strict=True) if a is not None]
        return ProgressTimeline(
            build_timeline(unlock_windows(games, first_xbox, now)),
            failed_games=len(played) - len(games),
            games_with_unlocks=sum(1 for _, a in games if any(x.is_unlocked for x in a)),
        )


def _chart_points(timeline: Timeline) -> dict[str, list[list[int]]]:
    """Each measure for app.js, one point per day (its closing totals) to keep it small:
    [days since 1970, high, low]."""
    return {
        measure.value: list(
            {(day := int(t.at.timestamp() // 86400)): [day, t.high, t.low] for t in totals}.values()
        )
        for measure, totals in timeline.series.items()
    }


def _start_thread(work: Callable[[], None]) -> None:
    threading.Thread(target=work, daemon=True).start()


class _AppState:
    """Per-process state: the in-flight sign-in and the overview (profile + game list).

    The overview is kept for a few minutes. After that, pages still get the kept copy
    straight away while a fresh one loads in the background, so nobody waits on Xbox
    except the very first time (or after Refresh, which asks for fresh data).
    """

    def __init__(
        self,
        backend: Backend,
        clock: Callable[[], float] = time.monotonic,
        run_in_background: Callable[[Callable[[], None]], None] = _start_thread,
    ) -> None:
        self.backend = backend
        self.pending_login: DeviceCode | None = None
        self._clock = clock
        self._run_in_background = run_in_background
        self._lock = threading.Lock()
        self._overview: _Kept[tuple[Profile, list[TitleProgress]]] | None = None
        self._refreshing = False
        self._generation = 0  # bumped by clear_cache, so a stale refresh can't land after it

    def overview(self) -> tuple[Profile, list[TitleProgress]]:
        with self._lock:
            kept = self._overview
            refresh = (
                kept is not None
                and self._clock() - kept.at >= OVERVIEW_CACHE_SECONDS
                and not self._refreshing
            )
            if refresh:
                self._refreshing = True
        if kept is None:
            return self._fetch()
        if refresh:
            self._run_in_background(self._refresh)
        return kept.value

    def clear_cache(self) -> None:
        with self._lock:
            self._overview = None
            self._generation += 1

    def _fetch(self) -> tuple[Profile, list[TitleProgress]]:
        with self._lock:
            generation = self._generation
        client = self.backend.client()
        # Two independent Xbox requests: make them at the same time.
        with ThreadPoolExecutor(max_workers=1) as pool:
            titles = pool.submit(client.title_history)
            profile = client.profile()
            overview = (profile, titles.result())
        with self._lock:
            if generation == self._generation:
                self._overview = _Kept(self._clock(), overview)
        return overview

    def _refresh(self) -> None:
        try:
            self._fetch()
        except Exception:  # keep showing the kept copy; the next page view tries again
            logger.warning("Couldn't refresh the overview in the background", exc_info=True)
        finally:
            with self._lock:
                self._refreshing = False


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
    clock: Callable[[], float] = time.monotonic,
    run_in_background: Callable[[Callable[[], None]], None] = _start_thread,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> FastAPI:
    settings = settings or SettingsStore(path=None)
    hall_of_fame = hall_of_fame or HallOfFameStore(path=None)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        if on_shutdown:
            on_shutdown()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    state = _AppState(backend, clock=clock, run_in_background=run_in_background)
    game_achievements = GameAchievements(clock=clock)
    store_details = StoreDetails(screenshots, clock=clock)
    showcase = RarestShowcase(game_achievements)
    progress_history = ProgressHistory(game_achievements)
    templates = Jinja2Templates(directory=HERE / "templates")
    templates.env.filters["date"] = _format_date
    templates.env.filters["number"] = lambda n: f"{n:,}"
    templates.env.filters["percent"] = format_percent
    templates.env.filters["art"] = store_image
    templates.env.globals["Rarity"] = Rarity
    templates.env.globals["TILE_ART_WIDTH"] = TILE_ART_WIDTH
    templates.env.globals["GAME_ART_WIDTH"] = GAME_ART_WIDTH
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
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Speculation-Rules"] = f'"{SPECULATION_RULES_PATH}"'
        return response

    @app.get(SPECULATION_RULES_PATH)
    def speculation_rules() -> JSONResponse:
        return JSONResponse(SPECULATION_RULES, media_type="application/speculationrules+json")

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
    def games(request: Request) -> Response:
        if not backend.is_signed_in():
            return RedirectResponse("/login", status_code=303)
        profile, titles = state.overview()
        return templates.TemplateResponse(
            request, "games.html", {"profile": profile, "titles": titles}
        )

    @app.get("/profile", response_class=HTMLResponse)
    def profile_page(request: Request) -> Response:
        if not backend.is_signed_in():
            return RedirectResponse("/login", status_code=303)
        profile, titles = state.overview()
        return templates.TemplateResponse(
            request,
            "profile.html",
            {
                "profile": profile,
                "stats": ProfileStats.from_overview(profile, titles),
                "hall_of_fame": hall_of_fame.entries(),
                "hall_of_fame_slots": hall_of_fame.slots,
            },
        )

    @app.get("/showcase", response_class=HTMLResponse)
    def rarest_showcase(request: Request) -> Response:
        """The profile page's "rarest achievements" section, fetched after the page loads."""
        if not backend.is_signed_in():
            return Response(status_code=401)
        _, titles = state.overview()
        return templates.TemplateResponse(
            request,
            "showcase.html",
            {"entries": showcase.rarest(backend.client(), titles)},
        )

    @app.get("/profile/timeline", response_class=HTMLResponse)
    def progress_timeline(request: Request) -> Response:
        """The profile page's progress chart, fetched after the page loads."""
        if not backend.is_signed_in():
            return Response(status_code=401)
        _, titles = state.overview()
        first_xbox = parse_month(settings.load().first_xbox)
        progress = progress_history.build(backend.client(), titles, first_xbox, now())
        return templates.TemplateResponse(
            request,
            "timeline.html",
            {
                "timeline": progress.timeline,
                "failed_games": progress.failed_games,
                "points": _chart_points(progress.timeline),
                "measures": list(Measure),
                # Every measure shares one timeline, from the earliest possible unlock.
                "start_day": int(progress.timeline.start.timestamp() // 86400),
                "first_xbox": first_xbox,
                # Played, but with nothing unlocked to date them by.
                "games_without_unlocks": len(titles) - progress.games_with_unlocks,
            },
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
        # Store details and achievements are separate Xbox requests: make them together.
        # Both are kept in memory, so a repeat visit makes no requests at all.
        with ThreadPoolExecutor(max_workers=1) as pool:
            details = pool.submit(store_details.get, xbox, title)
            shown = sort_for_display(game_achievements.all_in(xbox, title))
            details_result = details.result()
        unlocked = [a for a in shown if a.is_unlocked]
        return templates.TemplateResponse(
            request,
            "game.html",
            {
                "profile": profile,
                "title": title,
                "details": details_result,
                "achievements": shown,
                "unlocked_count": len(unlocked),
                "earned_gamerscore": sum(a.gamerscore for a in unlocked),
                "total_gamerscore": sum(a.gamerscore for a in shown),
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
        """The profile page's hall of fame, re-fetched by app.js after adding or removing."""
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
            game_achievements.unlocked_in(backend.client(), title),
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
        next_page: str = Form("/profile", alias="next"),
    ) -> Response:
        title = find_title(title_id)
        unlocked = game_achievements.unlocked_in(backend.client(), title)
        achievement = next((a for a in unlocked if a.id == achievement_id), None)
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
        next_page: str = Form("/profile", alias="next"),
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
            {
                "profile": profile,
                "settings": settings.load(),
                "saved": saved,
                "this_month": month_input(now()),
            },
        )

    @app.post("/settings", dependencies=[Depends(require_same_origin)])
    def save_settings(
        always_show_secrets: bool = Form(False), first_xbox: str = Form("")
    ) -> Response:
        # An unticked checkbox isn't submitted at all, hence the False default.
        month = parse_month(first_xbox)
        settings.save(
            Settings(always_show_secrets=always_show_secrets, first_xbox=month_input(month))
        )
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
            game_achievements.clear()
        return JSONResponse({"status": status.value})

    @app.post("/refresh", dependencies=[Depends(require_same_origin)])
    def refresh() -> Response:
        state.clear_cache()
        return RedirectResponse("/", status_code=303)

    @app.post("/logout", dependencies=[Depends(require_same_origin)])
    def logout() -> Response:
        backend.sign_out()
        state.clear_cache()
        game_achievements.clear()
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
