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
    // Microsoft Store art for Xbox 360 games has the Xbox 360 strip down the side.
    imageUrl: storeArt(
      "23404.69990143727992974.16bff752-5372-46cd-81cb-7717c96040fe.4b8eb882-2ac4-4f4b-b8d7-4f217195e75b",
    ),
  },
  {
    titleId: String(0x4d5307f1),
    name: "Fable II",
    xbox360: true,
    gamerscore: 1050,
    total: 1350,
    played: "2008-11-02",
    imageUrl: storeArt(
      "12706.66274487452813675.86971dec-0f03-42bb-b657-322859f064f4.5b8be489-c377-4439-a4a5-5564da9a165b",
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

const toTitle = (sample: Sample): Title => ({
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
});

export const sampleGames = SAMPLES.map(toTitle);

// More of Microsoft's games, for the wall behind the banner: name, Xbox 360 or not, the
// made-up player's gamerscore, the game's (from TrueAchievements), last played, Store art.
const OTHERS: [string, boolean, number, number, string, string][] = [
  [
    "Halo Wars 2",
    false,
    640,
    1750,
    "2017-03-04",
    "6988.65725545105982012.dc60ea56-9bb2-4142-834c-4b9b36721d59.2916b95f-d0de-4b95-ac63-d93af47d4ec7",
  ],
  [
    "Ori and the Will of the Wisps",
    false,
    1000,
    1000,
    "2020-03-22",
    "37519.14047496556148589.9fda5cef-7995-4dbb-a626-66d2ab3feb4f.c81b9aaa-f139-44ac-b9ca-0aa0dd0cbffb",
  ],
  [
    "Crackdown",
    true,
    1250,
    1250,
    "2007-03-10",
    "54667.66831976381179541.2c21c831-d350-4ce2-84f7-5eca93660c20.598435b7-fdc1-4cda-a09d-89754f15ca71",
  ],
  [
    "Forza Horizon 4",
    false,
    2290,
    3610,
    "2019-01-12",
    "2050.14339303838396367.725ab8dd-f8b7-4a29-a351-45ebd5d66edd.101ea039-4868-42ba-a0fe-835c1b2f1a52",
  ],
  [
    "Kameo: Elements of Power",
    true,
    420,
    1000,
    "2006-01-08",
    "15560.71331020072920166.7e86d9ef-4edb-4eef-a0c8-86f5c9475e2f.aaf8b307-2d84-49cc-af67-613f0a8e8d8e",
  ],
  [
    "Psychonauts 2",
    false,
    760,
    1000,
    "2021-09-05",
    "17302.13578175979543723.424401c3-5602-4e35-abfc-c00f9156296a.e6d1e593-0006-4b73-886e-dd37b6626198",
  ],
  [
    "Gears of War 3",
    true,
    1640,
    2000,
    "2011-10-02",
    "17664.68607194681373551.b4c09a44-be36-42d6-96c5-4a33b566becd.f0735af8-acef-4b7e-b40c-d0d2b622dd37",
  ],
  [
    "Gears 5",
    false,
    1210,
    2500,
    "2019-09-28",
    "45218.65494054591008504.7da34730-f3b8-4554-bade-55b9bc0b3e41.458705a0-4446-4d96-8ed3-4c46531bbe85",
  ],
  [
    "Sea of Thieves",
    false,
    1480,
    6310,
    "2026-11-02",
    "1953.14554784103656548.069efce3-9249-4074-a169-183b727043f8.2d796a4d-6b1a-452d-8172-5b6edb68fc3c",
  ],
  [
    "Viva Piñata",
    true,
    1000,
    1000,
    "2007-01-20",
    "29891.69993262899909428.0190d6b7-60eb-4d3f-bd16-b44c0e303861.a44fc632-9741-443e-863c-cd2fce2e955b",
  ],
  [
    "Perfect Dark Zero",
    true,
    380,
    1000,
    "2005-12-17",
    "21399.63613604984995316.d403620a-54b7-4a68-9850-e3bfda4c2552.9ba8a8e5-8c96-45b2-83cf-8eeef411eb81",
  ],
  [
    "Grounded",
    false,
    870,
    3300,
    "2022-10-15",
    "43675.14280109286674604.0f240f37-6e7f-43b4-bd81-aabc884bc103.0aabbba3-e5f5-4665-9eac-7a9c36f80430",
  ],
  [
    "Ori and the Blind Forest",
    false,
    815,
    1000,
    "2015-04-03",
    "50883.64380020109914519.db17d3d9-50d5-4f2b-b4a4-ac5d6eb8b882.af480eb3-6e41-4674-b220-3251642f9204",
  ],
  [
    "Halo 4",
    true,
    1880,
    2000,
    "2012-11-24",
    "33906.65836138375483356.d1034d7b-8f8b-4453-99c9-f114455e8e51.55ce886c-d3c5-41e0-a9d3-c016fc4aed9a",
  ],
  [
    "Halo: Reach",
    true,
    1700,
    1700,
    "2010-10-09",
    "11794.70854037491002259.a70a576f-8657-49f4-bf56-2bf1592f891a.aa8b9d97-09a7-4e97-bb50-17b171bcabed",
  ],
  [
    "Crackdown 2",
    true,
    650,
    1500,
    "2010-07-17",
    "53943.64375930417563211.9380ebd5-b334-4a01-9c31-e3f6b3426f0f.82dfed4f-24cd-46f7-910e-ef4a178a6cad",
  ],
  [
    "Forza Horizon 3",
    false,
    1560,
    3000,
    "2016-10-15",
    "15767.13510798886196618.7b563777-0837-4cb2-97f3-546ddb595198.3852efb4-2956-433f-a763-44732ac8338b",
  ],
  [
    "Fable III",
    true,
    1250,
    1250,
    "2010-11-13",
    "49206.68952782261614407.207517f2-cff8-4d40-84e1-b44139d6e70b.77a300c7-676b-4530-ae94-7438be18bd8e",
  ],
  [
    "Gears of War 4",
    false,
    1325,
    4000,
    "2016-10-29",
    "27107.13510798887356280.e9581154-ba55-457f-9b5f-4285b6036ba9.852cd1b9-b6db-430f-a640-b02d32c72c05",
  ],
  [
    "Hellblade II: Senua's Saga",
    false,
    1100,
    1100,
    "2024-06-01",
    "48832.14301289549560004.f1ff7c98-dc44-454c-bfda-7a6374c95761.0aa3a278-274b-45cd-98c1-e290da3482fe",
  ],
  [
    "Halo 5: Guardians",
    false,
    980,
    1250,
    "2015-11-21",
    "64118.69279545232152045.f1a4a87c-fcc9-4b7c-a620-f6c56eb2d5ad.37725d25-3e41-41e7-a2ce-6b0f9994ef5c",
  ],
  [
    "State of Decay 2",
    false,
    715,
    2400,
    "2018-06-09",
    "62160.14425140369408817.14846606-f5bc-4fb1-b355-26ef6a25e847.e14fc031-2974-4b66-9f84-16cf8d0807e9",
  ],
  [
    "Gears of War 2",
    true,
    1525,
    1750,
    "2008-12-06",
    "22422.65595136073047161.857e51a5-2b52-4c0e-8ac2-92b6b4609fc2.575238f4-dafa-47d8-a0b9-0ab665f39566",
  ],
];
const others = OTHERS.map(([name, xbox360, gamerscore, total, played, art], i) =>
  toTitle({
    titleId: `wall-${i}`,
    name,
    xbox360,
    gamerscore,
    total,
    played,
    imageUrl: storeArt(art),
  }),
);

// Gamerscore, and global unlock rates from Xbox, as listed by TrueAchievements on 4 December 2026. Xbox only
// shares achievement pictures with a signed-in player, so each shows its game's art.
const rare = (name: string, game: Title, gamerscore: number, percent: number): GameAchievement => {
  const achievement: Achievement = {
    id: name,
    name,
    description: "",
    gamerscore,
    isUnlocked: true,
    unlockedAt: undefined,
    isSecret: false,
    iconUrl: art(game.imageUrl, 128),
    unlockedByPercent: percent,
  };
  return { titleId: game.titleId, titleName: game.name, achievement };
};

const [forza, halo3, fable, gears] = sampleGames as [Title, Title, Title, Title];

// Every tile a different game. The examples sit where the wall shows most, on a phone or a
// computer; the third row only shows when the banner grows taller.
const wallRows = [
  [others[0], halo3, gears, ...others.slice(1, 7)],
  [...others.slice(7, 10), forza, others[10], others[11], fable, others[12], others[13]],
  others.slice(14),
] as Title[][];
export const sampleRarest = [
  rare("Never Back Down", forza, 50, 0.05),
  rare("Seriously...", gears, 50, 1.07),
  rare("The Dollcatcher", fable, 10, 2.23),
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
  return (
    <div class="landing">
      <section class="landing-banner">
        <div class="landing-wall" inert aria-hidden="true">
          {wallRows.map((row, r) => (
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
        <p class="landing-notice muted">
          Halo, Gears of War, Forza, Fable and the other games shown on this page are © Microsoft
          Corporation. The examples on this page were made under Microsoft's{" "}
          <a href={GAME_CONTENT_RULES}>"Game Content Usage Rules"</a> using assets from Microsoft
          games, and Achievement World is not endorsed by or affiliated with Microsoft.
        </p>
      </div>
    </div>
  );
}
