import { render } from "preact";
import { MicrosoftAuth } from "./auth/microsoft";
import { XboxSession } from "./auth/xbox";
import { Library, startUp } from "./session";
import { deviceStore } from "./storage";
import { App, redirectUri } from "./ui/App";

const query = new URLSearchParams(location.search);
// Don't leave a sign-in code in the address bar (or in the browser's history).
if (query.size) history.replaceState(null, "", location.pathname);

const session = new XboxSession(new MicrosoftAuth(deviceStore), deviceStore);
const library = new Library(session, deviceStore);
const initial = startUp({ library, query, redirectUri: redirectUri(), sessionStorage });

const root = document.getElementById("app");
if (root) render(<App library={library} initial={initial} />, root);

// Quick starts and offline use, once the app is on a real site (see public/sw.js).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
