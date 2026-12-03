import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { beginSignIn } from "../auth/microsoft";
import type { XboxSession } from "../auth/xbox";
import type { AppState } from "../session";
import type { Profile } from "../xbox/api";

const numbers = new Intl.NumberFormat("en-GB");

export function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <svg class={`icon ${className}`} aria-hidden="true" focusable="false">
      <use href={`/icons.svg#${name}`} />
    </svg>
  );
}

function TopBar({ profile, onSignOut }: { profile?: Profile; onSignOut: () => void }) {
  return (
    <header class="topbar">
      <a class="brand" href="/">
        <Icon name="trophy" className="brand-icon" />
        <span class="brand-name">Achievement World</span>
      </a>
      {profile && (
        <div class="topbar-actions">
          <span class="profile">
            {profile.gamerpicUrl && (
              <img class="gamerpic" src={profile.gamerpicUrl} alt="" width={32} height={32} />
            )}
            <span class="gamertag">{profile.gamertag}</span>
          </span>
          <button class="button-quiet" type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      )}
    </header>
  );
}

function SignIn({ message }: { message: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const signIn = async () => {
    setBusy(true);
    location.assign(await beginSignIn(redirectUri(), sessionStorage));
  };
  return (
    <section class="login-card">
      <h1>Sign in</h1>
      <p class="muted">
        Sign in with the Microsoft account you use on Xbox. Your sign-in and your data stay in this
        browser.
      </p>
      <button class="button-primary" type="button" onClick={signIn} disabled={busy}>
        Sign in with Microsoft
      </button>
      {message && (
        <p class="error" role="alert">
          {message}
        </p>
      )}
    </section>
  );
}

function Welcome({ profile }: { profile: Profile }) {
  return (
    <section class="login-card">
      <h1>Hello, {profile.gamertag}</h1>
      <p>
        <strong>{numbers.format(profile.gamerscore)} G</strong>
      </p>
      <p class="muted">
        This is the new Achievement World, running entirely in your browser. Your games,
        achievements and profile arrive here stage by stage.
      </p>
    </section>
  );
}

export function redirectUri(): string {
  return `${location.origin}/`;
}

export function App({ session, initial }: { session: XboxSession; initial: Promise<AppState> }) {
  const [state, setState] = useState<AppState>({ kind: "loading" });
  useEffect(() => {
    initial.then(setState);
  }, [initial]);

  const signOut = async () => {
    await session.signOut();
    setState({ kind: "signed-out" });
  };

  let content: ComponentChildren;
  if (state.kind === "loading") content = <p class="muted">Loading…</p>;
  else if (state.kind === "signed-out") content = <SignIn message={state.message} />;
  else if (state.kind === "failed")
    content = (
      <p class="error" role="alert">
        {state.message}
      </p>
    );
  else content = <Welcome profile={state.profile} />;

  return (
    <>
      <TopBar
        {...(state.kind === "signed-in" ? { profile: state.profile } : {})}
        onSignOut={signOut}
      />
      <main class="container">{content}</main>
    </>
  );
}
