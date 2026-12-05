import { render } from "preact";
import { MicrosoftAuth } from "./auth/microsoft";
import { XboxSession } from "./auth/xbox";
import { atNewAddress, hasOwnData, isOldAddress } from "./moved";
import { Library, startUp } from "./session";
import { deviceStore } from "./storage";
import { App, redirectUri } from "./ui/App";
import icons from "./ui/icons.svg?raw";
// Bundled (with a new name each version), so a new page never gets an old saved stylesheet.
import "./styles.css";

const query = new URLSearchParams(location.search);
// Don't leave a sign-in code in the address bar (or in the browser's history).
if (query.size) history.replaceState(null, "", location.pathname);

// The old address sends you to the new one, unless you have things saved here to bring
// across first (the page says how). Not while signing in, which must finish where it began.
const moving = isOldAddress(location.hostname) && !query.size && !(await hasOwnData(deviceStore));
if (moving) location.replace(atNewAddress(location));

const session = new XboxSession(new MicrosoftAuth(deviceStore), deviceStore);
const library = new Library(session, deviceStore);
const initial = startUp({ library, query, redirectUri: redirectUri(), sessionStorage });

// The icons go into the page itself rather than being fetched as a separate file: a saved
// copy of an older icon file could otherwise be missing icons a newer version uses.
document.body.insertAdjacentHTML("afterbegin", icons);

const root = document.getElementById("app");
if (root && !moving) render(<App library={library} initial={initial} />, root);

// Quick starts and offline use, once the app is on a real site (see public/sw.js).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
