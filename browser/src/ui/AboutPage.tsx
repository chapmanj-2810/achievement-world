import { useEffect } from "preact/hooks";
import { Icon } from "./components";

const REPO = "https://github.com/chapmanj-2810/achievement-world";
export const GAME_CONTENT_RULES = "https://www.xbox.com/en-GB/developers/rules";

/**
 * About, privacy and legal notices. Microsoft's API terms ask for a privacy statement, and its
 * trademark guidelines and Game Content Usage Rules for the notices under "The small print".
 * Open to everyone, signed in or not. Keep "Last updated" current when the facts change.
 */
export function AboutPage() {
  useEffect(() => {
    document.title = "About and privacy · Achievement World";
  }, []);
  return (
    <>
      <a class="back" href="/">
        <Icon name="arrow-left" />
        Back
      </a>
      <article class="settings-card about">
        <h1>About and privacy</h1>
        <p>
          Achievement World is a free, independent fan project for tracking and exploring your Xbox
          achievements. It isn't affiliated with, endorsed by or sponsored by Microsoft.
        </p>

        <h2>Your privacy</h2>
        <p>
          <strong>Signing in</strong> happens on Microsoft's own sign-in page, so Achievement World
          never sees your password. It only uses that sign-in to read your Xbox profile, games and
          achievements.
        </p>
        <p>
          <strong>Your data stays on your device.</strong> Your sign-in, games, achievements,
          settings, tags, hall of fame, hunt and its journal are kept in this browser only. There
          are no accounts, no database, no analytics, no ads and no cookies. Your data is only used
          to show it to you, and is never sold or shared.
        </p>
        <p>
          <strong>What passes through on the way:</strong> Xbox only answers its own websites, so
          requests to Xbox (and a few artwork searches) pass through this site's relay, which keeps
          and logs nothing. The site is hosted by Cloudflare, which handles requests on the way
          under its own <a href="https://www.cloudflare.com/privacypolicy/">privacy policy</a>. To
          find artwork for games Xbox has no pictures of, a game's name (never anything about you)
          is looked up on the Microsoft Store, Steam and Wikipedia. When you search for a game to
          add to your hunt, what you type is sent to xbox.com's game search (through the relay), and
          the game you add is looked up on the Microsoft Store. Like any website, the servers that
          pictures come from see your IP address.
        </p>
        <p>
          <strong>Deleting your data:</strong> signing out deletes your sign-in, games and pictures
          from this device. Your settings, tags, hall of fame, hunt and journal stay, ready for next
          time: to remove them too, clear this site's data in your browser's settings. To withdraw
          Achievement World's access to your Microsoft account, go to{" "}
          <a href="https://account.live.com/consent/Manage">Microsoft's apps and services page</a>.
        </p>
        <p>
          <strong>Questions or concerns?</strong> Open an issue on{" "}
          <a href={`${REPO}/issues`}>GitHub</a>.
        </p>

        <h2>Accessibility</h2>
        <p>
          Achievement World should work for everyone, including with a screen reader, a keyboard,
          zoom or reduced motion. Read our{" "}
          <a href={`${REPO}/blob/main/ACCESSIBILITY.md`}>accessibility statement</a> for what we aim
          for and what we know isn't right yet. If something gets in your way,{" "}
          <a href={`${REPO}/issues/new?template=accessibility.yml`}>
            report an accessibility problem
          </a>
          .
        </p>

        <h2>The small print</h2>
        <p>
          Microsoft, Xbox, Xbox 360, Xbox One and Xbox Series X|S are trademarks of the Microsoft
          group of companies.
        </p>
        <p>
          Game names, artwork and achievements come from Xbox and other services, and belong to
          their respective owners. Microsoft's own games © Microsoft Corporation. Achievement World
          was created under Microsoft's <a href={GAME_CONTENT_RULES}>"Game Content Usage Rules"</a>{" "}
          using assets from Microsoft games, and it is not endorsed by or affiliated with Microsoft.
        </p>
        <p>
          The code is open source under the <a href={`${REPO}/blob/main/LICENSE`}>MIT licence</a>,
          on <a href={REPO}>GitHub</a>. Fonts: Space Grotesk and Manrope, under the SIL Open Font
          License.
        </p>
        <p class="muted">Last updated 6 December 2026.</p>
      </article>
    </>
  );
}
