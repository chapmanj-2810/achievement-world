import { execSync } from "node:child_process";
import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

// Shown in Settings, so you can tell which version a device is running. CI passes the
// commit in APP_COMMIT (a PR's own commit, not GitHub's test merge of it).
function version(): string {
  let commit = process.env.APP_COMMIT;
  try {
    commit ??= execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    commit = "unknown";
  }
  const date = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  // The preview is main plus the open PRs that pass their checks: CI lists them ("#3, #5").
  const prs = process.env.APP_PREVIEW_PRS;
  const preview = process.env.APP_PREVIEW ? ` (preview${prs ? `: ${prs}` : ""})` : "";
  return `Version ${commit.slice(0, 7)}${preview} · ${date}`;
}

export default defineConfig({
  plugins: [preact()],
  define: { __APP_VERSION__: JSON.stringify(version()) },
  server: { port: 5173, strictPort: true },
  // Never inline pictures as data: addresses, which the content security policy blocks.
  build: { target: "es2022", assetsInlineLimit: 0 },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
