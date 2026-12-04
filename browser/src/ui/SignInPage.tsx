/**
 * The page you see before signing in: what the app does, shown with examples, and the
 * button to sign in. The examples are real games and achievements (rarity as Xbox gave it,
 * December 2026) with a made-up player's progress, and coloured tiles in place of game art.
 */
import type { ComponentChildren } from "preact";
import type { GameAchievement } from "../profile";
import type { Achievement } from "../xbox/achievements";
import type { Title } from "../xbox/titles";
import { AchievementCard, Icon } from "./components";
import { GameCard } from "./GamesPage";

type Sample = [name: string, xbox360: boolean, gamerscore: number, total: number, played: string];

const SAMPLE_GAMES: readonly Sample[] = [
  ["Forza Horizon 5", false, 2140, 3000, "2026-11-20"],
  ["Red Dead Redemption 2", false, 820, 1000, "2026-10-12"],
  ["Halo 3", true, 1750, 1750, "2008-09-14"],
  ["Minecraft", false, 1370, 2980, "2026-08-03"],
  ["Gears of War", true, 1100, 1250, "2009-03-21"],
  ["The Elder Scrolls V: Skyrim", true, 990, 1550, "2012-01-08"],
  ["Halo Infinite", false, 750, 2020, "2026-06-30"],
  ["Fallout 4", false, 1600, 1600, "2024-02-17"],
  ["Grand Theft Auto V", true, 950, 1250, "2013-10-05"],
];

export const sampleGames: Title[] = SAMPLE_GAMES.map(
  ([name, xbox360, gamerscore, total, played], i) => ({
    titleId: `sample-${i}`,
    name,
    generation: xbox360 ? "xbox360" : "modern",
    currentAchievements: 0,
    totalAchievements: 0,
    currentGamerscore: gamerscore,
    totalGamerscore: total,
    progressPercentage: Math.round((gamerscore / total) * 100),
    lastPlayed: `${played}T20:00:00Z`,
    imageUrl: undefined,
    isMythic: name === "Halo 3",
    devices: xbox360 ? ["Xbox360"] : ["XboxSeries"],
  }),
);

// Global unlock rates from Xbox, as listed by TrueAchievements on 4 December 2026.
const rare = (name: string, titleName: string, percent: number): GameAchievement => {
  const achievement: Achievement = {
    id: name,
    name,
    description: "",
    gamerscore: 50,
    isUnlocked: true,
    unlockedAt: undefined,
    isSecret: false,
    iconUrl: undefined,
    unlockedByPercent: percent,
  };
  return { titleId: titleName, titleName, achievement };
};

export const sampleRarest = [
  rare("Gold Rush", "Red Dead Redemption 2", 0.07),
  rare("Headmaster", "Halo Infinite", 0.15),
  rare("Seriously...", "Gears of War", 1.07),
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
      <div>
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
  const rows = [0, 3, 6].map((start) => [...sampleGames, ...sampleGames].slice(start, start + 9));
  return (
    <div class="landing">
      <section class="landing-banner">
        <div class="landing-wall" inert aria-hidden="true">
          {rows.map((row, r) => (
            <ul class="landing-wall-row" key={r}>
              {row.map((title) => (
                <GameCard key={title.titleId} title={title} />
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
      </div>
    </div>
  );
}
