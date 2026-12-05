/**
 * How much of Cloudflare's free daily allowance the relay has used today.
 *
 * Every request to the relay (functions/relay) counts towards the Workers Free plan's
 * 100,000 requests a day, which resets at midnight UTC. Past that, the relay stops working
 * until the reset (pages still load). Cloudflare doesn't warn about it, so this asks
 * Cloudflare's analytics and prints "requests=N" and "percent=N" for the workflow.
 */
const DAILY_LIMIT = 100_000;
// The token only needs "Account Analytics: Read" (the CLOUDFLARE_ANALYTICS_TOKEN secret).
const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
if (!token || !account) throw new Error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are needed.");

const midnight = new Date();
midnight.setUTCHours(0, 0, 0, 0);

/** Requests since midnight UTC in one of Cloudflare's analytics tables, or null if this key can't read it. */
async function requestsSince(table) {
  const query = `query ($account: String!, $since: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      rows: ${table}(limit: 1, filter: { datetime_geq: $since }) { sum { requests } }
    } }
  }`;
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { account, since: midnight.toISOString() } }),
  });
  const body = await response.json();
  if (body.errors?.some((e) => e.extensions?.code === "authz")) return null;
  if (!response.ok || body.errors?.length) {
    // Messages only: they never contain the token.
    throw new Error(`Cloudflare analytics failed (${response.status}): ${JSON.stringify(body.errors)}`);
  }
  const rows = body.data.viewer.accounts[0]?.rows ?? [];
  return rows.reduce((n, row) => n + (row.sum?.requests ?? 0), 0);
}

// The relay. This must be readable: it's the point of the check.
const pages = await requestsSince("pagesFunctionsInvocationsAdaptiveGroups");
if (pages === null) throw new Error("The Cloudflare key can't read Pages analytics.");
// Any other Workers on the account share the allowance. The deploy key may not be allowed to
// read those; if so they're left out.
const workers = await requestsSince("workersInvocationsAdaptive");
const requests = pages + (workers ?? 0);
console.log(`pages=${pages}`);
console.log(`workers=${workers ?? "unknown"}`);
console.log(`requests=${requests}`);
console.log(`percent=${Math.round((requests / DAILY_LIMIT) * 100)}`);
