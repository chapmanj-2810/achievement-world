/**
 * The page you see before signing in: what the app does, shown with examples, and the
 * button to sign in. The examples are real games and achievements, with a made-up player's
 * progress. Only Microsoft's own games, whose art Microsoft's Game Content Usage Rules let us
 * show (with the notice at the bottom of the page); other publishers' art isn't ours to use.
 */
import type { ComponentChildren } from "preact";
import type { GameAchievement } from "../profile";
import type { Achievement } from "../xbox/achievements";
import { art, legacyMarketplaceImage, type Title } from "../xbox/titles";
import { GAME_CONTENT_RULES } from "./AboutPage";
import { AchievementCard, Icon } from "./components";
import { GameCard } from "./GamesPage";

const storeArt = (id: string) => `http://store-images.s-microsoft.com/image/apps.${id}`;

interface Sample {
  titleId: string; // Xbox's for Xbox 360 games, whose box art is found by it
  name: string;
  xbox360: boolean;
  gamerscore: number; // the made-up player's
  total: number; // the game's, add-ons included
  played: string;
  imageUrl: string;
}

const SAMPLES: readonly Sample[] = [
  // On a phone only the first two show: one new, one Xbox 360.
  {
    titleId: "sample-forza-horizon-5",
    name: "Forza Horizon 5",
    xbox360: false,
    gamerscore: 2140,
    total: 3000,
    played: "2026-11-20",
    imageUrl: storeArt(
      "18975.13718773309227929.bebdcc0e-1ed5-4778-8732-f4ef65a2f445.125d6b3b-492f-4e5f-8037-7ade230c8224",
    ),
  },
  {
    titleId: String(0x4d5307e6),
    name: "Halo 3",
    xbox360: true,
    gamerscore: 1750,
    total: 1750,
    played: "2008-09-14",
    // Its Microsoft Store art, with the Xbox 360 strip down the side.
    imageUrl: storeArt(
      "23404.69990143727992974.16bff752-5372-46cd-81cb-7717c96040fe.4b8eb882-2ac4-4f4b-b8d7-4f217195e75b",
    ),
  },
  {
    titleId: "sample-sea-of-thieves",
    name: "Sea of Thieves",
    xbox360: false,
    gamerscore: 1480,
    total: 6310,
    played: "2026-11-02",
    imageUrl: storeArt(
      "1953.14554784103656548.069efce3-9249-4074-a169-183b727043f8.2d796a4d-6b1a-452d-8172-5b6edb68fc3c",
    ),
  },
  {
    titleId: String(0x4d5307d5),
    name: "Gears of War",
    xbox360: true,
    gamerscore: 1100,
    total: 1250,
    played: "2009-03-21",
    imageUrl: legacyMarketplaceImage(String(0x4d5307d5), "boxartlg.jpg"),
  },
];

export const sampleGames: Title[] = SAMPLES.map((sample) => ({
  titleId: sample.titleId,
  name: sample.name,
  generation: sample.xbox360 ? "xbox360" : "modern",
  currentAchievements: 0,
  totalAchievements: 0,
  currentGamerscore: sample.gamerscore,
  totalGamerscore: sample.total,
  progressPercentage: Math.round((sample.gamerscore / sample.total) * 100),
  lastPlayed: `${sample.played}T20:00:00Z`,
  imageUrl: sample.imageUrl,
  isMythic: sample.name === "Halo 3",
  devices: sample.xbox360 ? ["Xbox360"] : ["XboxSeries"],
}));

// Global unlock rates from Xbox, as listed by TrueAchievements on 4 December 2026. Xbox only
// shares achievement pictures with a signed-in player, so each shows its game's art.
const rare = (name: string, game: Title, percent: number): GameAchievement => {
  const achievement: Achievement = {
    id: name,
    name,
    description: "",
    gamerscore: 50,
    isUnlocked: true,
    unlockedAt: undefined,
    isSecret: false,
    iconUrl: art(game.imageUrl, 128),
    unlockedByPercent: percent,
  };
  return { titleId: game.titleId, titleName: game.name, achievement };
};

const [forza, , seaOfThieves, gears] = sampleGames as [Title, Title, Title, Title];
export const sampleRarest = [
  rare("Never Back Down", forza, 0.05),
  rare("Tentacled Tribute", seaOfThieves, 0.06),
  rare("Seriously...", gears, 1.07),
];

// A made-up player's gamerscore, in thousands, from 2007 to now.
const PROGRESS = [0, 1.2, 2.1, 2.6, 4.4, 5.2, 7.9, 9.1, 12.4, 15.8, 18.2, 21.9, 24.1, 29.6, 33];
const CHART_W = 520;
const CHART_H = 170;

function SampleChart() {
  const top = Math.max(...PROGRESS) * 1.05;
  const points = PROGRESS.map((v, i) => [
    (i * CHART_W) / (PROGRESS.length - 1),
    CHART_H - (v / top) * CHART_H,
  ]);
  const line = points.map(([x, y], i) => `${i ? "L" : "M"}${x?.toFixed(1)},${y?.toFixed(1)}`);
  return (
    <figure class="landing-chart">
      <figcaption>
        <strong>Gamerscore over time</strong>
        <span class="muted">2007 – now</span>
      </figcaption>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden="true">
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            class="landing-chart-grid"
            x1={0}
            x2={CHART_W}
            y1={CHART_H * f}
            y2={CHART_H * f}
          />
        ))}
        <path
          class="landing-chart-area"
          d={`${line.join("")}L${CHART_W},${CHART_H}L0,${CHART_H}Z`}
        />
        <path class="landing-chart-line" d={line.join("")} />
      </svg>
    </figure>
  );
}

function SignInButton({ busy, onSignIn }: { busy: boolean; onSignIn: () => void }) {
  return (
    <div class="landing-cta">
      <button
        class="button-primary landing-sign-in"
        type="button"
        onClick={onSignIn}
        disabled={busy}
      >
        Sign in with Microsoft
      </button>
      <p class="landing-reassure">
        <Icon name="lock" />
        You sign in on Microsoft's own page. We never see your password.
      </p>
    </div>
  );
}

function Promises() {
  return (
    <ul class="landing-promises">
      {[
        "Free",
        "Your data stays on your device",
        "Works on any phone or computer",
        "Open source",
      ].map((text) => (
        <li key={text}>
          <Icon name="check" />
          {text}
        </li>
      ))}
    </ul>
  );
}

function Feature({
  icon,
  title,
  children,
  example,
}: {
  icon: string;
  title: string;
  children: ComponentChildren;
  example: ComponentChildren;
}) {
  return (
    <section class="landing-feature">
      <div class="landing-feature-text">
        <span class="landing-feature-icon">
          <Icon name={icon} />
        </span>
        <h2>{title}</h2>
        <p class="muted">{children}</p>
      </div>
      {/* Examples to look at: not links you can follow, and the words say what they show. */}
      <div class="landing-example" inert aria-hidden="true">
        {example}
      </div>
    </section>
  );
}

export function SignInPage({
  busy,
  offline,
  message,
  onSignIn,
}: {
  busy: boolean;
  offline: boolean;
  message: string | undefined;
  onSignIn: () => void;
}) {
  const disabled = busy || offline;
  const around = Array.from({ length: 12 }, (_, i) => sampleGames[i % sampleGames.length] as Title);
  const rows = [0, 1, 2].map((start) => around.slice(start, start + 9));
  return (
    <div class="landing">
      <section class="landing-banner">
        <div class="landing-wall" inert aria-hidden="true">
          {rows.map((row, r) => (
            <ul class="landing-wall-row" key={r}>
              {row.map((title, i) => (
                <GameCard key={`${title.titleId}-${i}`} title={title} />
              ))}
            </ul>
          ))}
        </div>
        <div class="container landing-intro">
          <h1>Every Xbox achievement you've earned, in one place.</h1>
          <p class="landing-lead">
            See all your games, your rarest unlocks and how far you've come, on any phone or
            computer. Back to the Xbox 360.
          </p>
          <SignInButton busy={disabled} onSignIn={onSignIn} />
          {offline && <p>You're offline. Connect to the internet to sign in.</p>}
          {message && (
            <p class="landing-error" role="alert">
              {message}
            </p>
          )}
          <Promises />
        </div>
      </section>
      <div class="container">
        <Feature
          icon="gamepad"
          title="All your games"
          example={
            <ul class="game-grid">
              {sampleGames.slice(0, 3).map((title) => (
                <GameCard key={title.titleId} title={title} />
              ))}
            </ul>
          }
        >
          Every game you've played, from Xbox 360 to today. Search, filter and sort, and see what's
          left to unlock.
        </Feature>
        <Feature
          icon="ultra-rare"
          title="Your rarest achievements"
          example={
            <ol class="carousel">
              {sampleRarest.map((entry) => (
                <li class="ach-card" key={entry.achievement.id}>
                  <AchievementCard entry={entry} />
                </li>
              ))}
            </ol>
          }
        >
          Find the unlocks that only a handful of players have, ranked by how rare they are.
        </Feature>
        <Feature icon="star" title="How far you've come" example={<SampleChart />}>
          A chart of your progress since your first Xbox, including offline Xbox 360 unlocks.
        </Feature>
        <section class="landing-closing">
          <h2>Ready to see yours?</h2>
          <SignInButton busy={disabled} onSignIn={onSignIn} />
          <Promises />
        </section>
        <p class="landing-notice muted">
          Halo, Gears of War, Forza Horizon and Sea of Thieves are © Microsoft Corporation. The
          examples on this page were made under Microsoft's{" "}
          <a href={GAME_CONTENT_RULES}>"Game Content Usage Rules"</a> using assets from Microsoft
          games, and Achievement World is not endorsed by or affiliated with Microsoft.
        </p>
      </div>
    </div>
  );
}
