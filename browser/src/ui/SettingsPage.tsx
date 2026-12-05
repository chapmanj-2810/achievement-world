/** Settings, and backing up (or restoring) your settings, tags and hall of fame. */
import { useRef, useState } from "preact/hooks";
import { type Backup, BackupError, backupFileName, readBackup } from "../backup";
import type { Restored } from "../session";
import { firstXboxMonth, firstXboxYears, MONTH_NAMES, type Settings } from "../settings";
import { Icon, Select } from "./components";

/** Far bigger than any real backup (50 achievements is about 30 KB). */
const MAX_BACKUP_BYTES = 1_000_000;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What restoring did, in a sentence or two. */
export function restoredMessage(restored: Restored, inBackup: number, skipped: number): string {
  const { added, left } = restored;
  let message =
    added > 0
      ? `Restored your settings and added ${plural(added, "achievement", "achievements")} to your hall of fame.`
      : inBackup > 0
        ? "Restored your settings. Your hall of fame already had everything in the backup."
        : "Restored your settings.";
  if (restored.tagged > 0)
    message += ` Added tags to ${plural(restored.tagged, "achievement", "achievements")}.`;
  if (left > 0)
    message += ` ${plural(left, "achievement", "achievements")} didn't fit: your hall of fame is full.`;
  if (skipped > 0)
    message += ` ${plural(skipped, "achievement", "achievements")} in the file couldn't be read, so ${skipped === 1 ? "was" : "were"} left out.`;
  return message;
}

function SettingsForm({
  settings,
  onSave,
  now,
}: {
  settings: Settings;
  onSave: (settings: Settings) => Promise<void>;
  now: number;
}) {
  const [alwaysShowSecrets, setAlwaysShowSecrets] = useState(settings.alwaysShowSecrets);
  // Two dropdowns rather than <input type="month">, which Safari on a Mac shows as a plain
  // text box: anything typed in another format would be quietly lost.
  const [year, setYear] = useState(settings.firstXbox.slice(0, 4));
  const [month, setMonth] = useState(String(Number(settings.firstXbox.slice(5, 7)) || ""));
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState(false);
  const changed = (change: () => void) => {
    change();
    setSaved(false);
    setProblem(undefined);
  };
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const firstXbox = firstXboxMonth(month, year, now);
        if ("problem" in firstXbox) {
          setProblem(firstXbox.problem);
          return;
        }
        await onSave({ alwaysShowSecrets, firstXbox: firstXbox.value });
        setSaved(true);
      }}
    >
      <fieldset>
        <legend>Secret achievements</legend>
        <label class="setting">
          <input
            type="checkbox"
            checked={alwaysShowSecrets}
            onChange={(event) => changed(() => setAlwaysShowSecrets(event.currentTarget.checked))}
          />
          <span>
            <strong>Always show secret achievements</strong>
            <span class="muted">
              Show the name and description of secret achievements you haven't unlocked yet. When
              this is off, they stay hidden until you click one.
            </span>
          </span>
        </label>
      </fieldset>
      <fieldset>
        <legend>Progress over time</legend>
        {/* biome-ignore lint/a11y/useSemanticElements: already inside a fieldset */}
        <div
          class="setting setting-field"
          role="group"
          aria-labelledby="first-xbox"
          aria-describedby="first-xbox-help"
        >
          <span>
            <strong id="first-xbox">When did you get your first Xbox?</strong>
            <span class="muted" id="first-xbox-help">
              Some older unlocks have no date. The chart on your profile won't place them any
              earlier than this. Leave it blank to use your first dated unlock.
            </span>
          </span>
          <div class="month-picker">
            <Select>
              <select
                aria-label="Month"
                value={month}
                onChange={(event) => changed(() => setMonth(event.currentTarget.value))}
              >
                <option value="">Month</option>
                {MONTH_NAMES.map((name, i) => (
                  <option value={String(i + 1)} key={name}>
                    {name}
                  </option>
                ))}
              </select>
            </Select>
            <Select>
              <select
                aria-label="Year"
                value={year}
                onChange={(event) => changed(() => setYear(event.currentTarget.value))}
              >
                <option value="">Year</option>
                {firstXboxYears(now).map((value) => (
                  <option value={String(value)} key={value}>
                    {value}
                  </option>
                ))}
              </select>
            </Select>
          </div>
          {problem && (
            <p class="error" role="alert">
              {problem}
            </p>
          )}
        </div>
      </fieldset>
      <div class="settings-actions">
        <button class="button-primary" type="submit">
          Save
        </button>
        {saved && (
          <span class="saved" role="status">
            <Icon name="check" />
            Saved
          </span>
        )}
      </div>
    </form>
  );
}

function BackupSection({
  onBackup,
  onRestore,
  now,
}: {
  onBackup: () => Promise<Backup>;
  onRestore: (backup: Backup) => Promise<Restored>;
  now: number;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string }>();

  const download = async () => {
    setOutcome(undefined);
    try {
      const backup = await onBackup();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = backupFileName(backup.gamertag, now);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setOutcome({ ok: false, message: "Couldn't make a backup. Try again." });
    }
  };

  const restore = async (chosen: File | undefined) => {
    if (!chosen) return;
    setBusy(true);
    setOutcome(undefined);
    try {
      if (chosen.size > MAX_BACKUP_BYTES)
        throw new BackupError("That file is too big to be a backup.");
      const { backup, skipped } = readBackup(await chosen.text());
      const restored = await onRestore(backup);
      setOutcome({
        ok: true,
        message: restoredMessage(restored, backup.hallOfFame.length, skipped),
      });
    } catch (error) {
      setOutcome({
        ok: false,
        message:
          error instanceof BackupError ? error.message : "Couldn't restore that backup. Try again.",
      });
    } finally {
      setBusy(false);
      if (file.current) file.current.value = ""; // so choosing the same file again works
    }
  };

  return (
    <fieldset>
      <legend>Backup</legend>
      <p class="muted backup-note">
        Your settings, tags and hall of fame are kept in this browser only. Download a backup to
        keep them safe, or to move them to another device or browser.
      </p>
      <div class="settings-actions">
        <button class="button-quiet" type="button" onClick={download}>
          Download a backup
        </button>
        <button
          class="button-quiet"
          type="button"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          {busy ? "Restoring…" : "Restore from a backup"}
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Backup file"
          onChange={(event) => restore(event.currentTarget.files?.[0])}
        />
      </div>
      <div aria-live="polite">
        {outcome && (
          <p
            class={outcome.ok ? "saved backup-outcome" : "error backup-outcome"}
            role={outcome.ok ? "status" : "alert"}
          >
            {outcome.ok && <Icon name="check" />}
            {outcome.message}
          </p>
        )}
      </div>
    </fieldset>
  );
}

export function SettingsPage({
  settings,
  onSave,
  onBackup,
  onRestore,
  now = Date.now(),
}: {
  settings: Settings;
  onSave: (settings: Settings) => Promise<void>;
  onBackup: () => Promise<Backup>;
  onRestore: (backup: Backup) => Promise<Restored>;
  now?: number;
}) {
  // Restoring a backup changes the settings, so the form starts again from them.
  const [restores, setRestores] = useState(0);
  const restore = async (backup: Backup) => {
    const restored = await onRestore(backup);
    setRestores((count) => count + 1);
    return restored;
  };
  return (
    <>
      <a class="back" href="/">
        <Icon name="arrow-left" />
        All games
      </a>
      <section class="settings-card">
        <h1>Settings</h1>
        <SettingsForm key={restores} settings={settings} onSave={onSave} now={now} />
        <BackupSection onBackup={onBackup} onRestore={restore} now={now} />
      </section>
      <p class="muted app-version">{__APP_VERSION__}</p>
    </>
  );
}
